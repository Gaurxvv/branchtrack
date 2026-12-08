import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExtractedApplication } from '@job-tracker/core';

const { mockDbSelect, mockDbUpdate } = vi.hoisted(() => ({
  mockDbSelect: vi.fn(),
  mockDbUpdate: vi.fn(),
}));

vi.mock('@/db', () => ({
  db: {
    select: mockDbSelect,
    update: mockDbUpdate,
  },
}));

vi.mock('@/lib/auth', () => ({
  requireOwnerSession: vi.fn(),
}));

import { requireOwnerSession } from '@/lib/auth';
import { ownerSettings } from '@/db/schema';
import { POST as cronPost } from '../app/api/cron/gmail-sync/route';
import { POST as manualSyncPost } from '../app/api/sync/gmail/route';
import { encryptSecret } from '../lib/crypto';
import {
  parseGmailMessage,
  syncGmailForOwner,
  type GmailMessagePayload,
  type GmailSyncDeps,
} from '../lib/gmail-sync';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('parseGmailMessage', () => {
  it('extracts headers, direction, body text, and PDF resume attachment presence', () => {
    const raw: GmailMessagePayload = {
      id: 'msg-100',
      threadId: 'thr-200',
      internalDate: String(Date.UTC(2026, 11, 4, 10, 0, 0)),
      labelIds: ['SENT'],
      snippet: 'Hi, applying for Staff Frontend role',
      payload: {
        headers: [
          { name: 'From', value: 'gaurav@gmail.com' },
          { name: 'To', value: 'founder@acme.io' },
          { name: 'Subject', value: 'Application: Staff Frontend Engineer' },
        ],
        parts: [
          {
            mimeType: 'text/plain',
            body: { data: Buffer.from('Attached my resume for Staff Frontend.').toString('base64url') },
          },
          {
            filename: 'Gaurav_Resume.pdf',
            mimeType: 'application/pdf',
            body: { attachmentId: 'att-1' },
          },
        ],
      },
    };

    const parsed = parseGmailMessage(raw);
    expect(parsed.direction).toBe('sent');
    expect(parsed.hasResumeAttachment).toBe(true);
    expect(parsed.body).toContain('Attached my resume');
    expect(parsed.threadId).toBe('thr-200');
    expect(parsed.from).toBe('gaurav@gmail.com');
    expect(parsed.to).toBe('founder@acme.io');
    expect(parsed.subject).toBe('Application: Staff Frontend Engineer');
    expect(parsed.occurredAt.toISOString()).toBe('2026-12-04T10:00:00.000Z');
  });

  it('handles inbox messages, nested multipart text, doc attachments, and snippet fallback', () => {
    const raw: GmailMessagePayload = {
      id: 'msg-101',
      threadId: 'thr-201',
      labelIds: ['INBOX'],
      snippet: 'Thank you for applying to Vercel',
      payload: {
        headers: [
          { name: 'from', value: 'jobs@greenhouse.io' },
          { name: 'to', value: 'gaurav@gmail.com' },
          { name: 'subject', value: 'Your application to Vercel' },
        ],
        parts: [
          {
            mimeType: 'multipart/alternative',
            parts: [
              {
                mimeType: 'text/html',
                body: { data: Buffer.from('<p>Ignored HTML</p>').toString('base64url') },
              },
            ],
          },
          {
            filename: 'CV.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            body: { attachmentId: 'att-2' },
          },
        ],
      },
    };

    const parsed = parseGmailMessage(raw);
    expect(parsed.direction).toBe('inbox');
    expect(parsed.hasResumeAttachment).toBe(true);
    expect(parsed.body).toBe('Thank you for applying to Vercel');
  });

  it('detects calendar reply attachments', () => {
    const raw: GmailMessagePayload = {
      id: 'msg-cal',
      threadId: 'thr-cal',
      labelIds: ['SENT'],
      snippet: 'Accepted invite',
      payload: {
        headers: [
          { name: 'From', value: 'gaurav@gmail.com' },
          { name: 'To', value: 'recruiter@acme.io' },
          { name: 'Subject', value: 'Re: Intro call' },
        ],
        parts: [
          {
            mimeType: 'text/calendar',
            filename: 'invite.ics',
            body: { data: Buffer.from('BEGIN:VCALENDAR').toString('base64url') },
          },
        ],
      },
    };

    const parsed = parseGmailMessage(raw);
    expect(parsed.isCalendarReply).toBe(true);
  });
});

describe('syncGmailForOwner', () => {
  const sampleExtracted: ExtractedApplication = {
    isJobRelated: true,
    intent: 'new_application',
    companyName: 'Vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Staff Frontend Engineer',
    roleCategory: 'frontend',
    source: 'company_site',
    statusUpdate: 'applied',
    eventType: 'applied',
    summary: 'Application sent to Vercel',
    jdSummary: null,
    confidence: 0.92,
  };

  function makeGmailFetchMock(routes: Record<string, { status: number; body: unknown }>) {
    return vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        const match = routes['oauth:token'];
        return {
          ok: (match?.status ?? 200) < 400,
          status: match?.status ?? 200,
          json: async () => match?.body ?? { access_token: 'access-123' },
          text: async () =>
            typeof match?.body === 'string' ? match.body : JSON.stringify(match?.body ?? {}),
        } as Response;
      }

      const prefix = 'https://gmail.googleapis.com/gmail/v1/users/me/';
      const path = url.startsWith(prefix) ? url.slice(prefix.length) : url;
      const match = routes[path];
      if (!match) {
        return {
          ok: false,
          status: 404,
          json: async () => ({ error: 'not found' }),
          text: async () => 'not found',
        } as Response;
      }
      return {
        ok: match.status >= 200 && match.status < 300,
        status: match.status,
        json: async () => match.body,
        text: async () =>
          typeof match.body === 'string' ? match.body : JSON.stringify(match.body),
      } as Response;
    }) as unknown as typeof fetch;
  }

  it('throws when Gmail is not connected or ENCRYPTION_KEY is missing', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    await expect(
      syncGmailForOwner({
        getOwnerSettings: async () => null,
      })
    ).rejects.toThrow('Gmail is not connected yet');

    vi.stubEnv('ENCRYPTION_KEY', '');
    await expect(
      syncGmailForOwner({
        getOwnerSettings: async () => ({
          id: 1,
          ownerEmail: 'gaurav@gmail.com',
          encryptedGmailRefreshToken: 'abc:def:123',
          gmailHistoryId: null,
          gmailTokenInvalid: false,
        }),
      })
    ).rejects.toThrow('Gmail is not connected yet');
  });

  it('marks gmailTokenInvalid=true when OAuth token refresh fails with invalid_grant', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const updateOwnerSettings = vi.fn(async () => {});

    const fetchFn = makeGmailFetchMock({
      'oauth:token': { status: 400, body: '{"error":"invalid_grant"}' },
    });

    await expect(
      syncGmailForOwner({
        getOwnerSettings: async () => ({
          id: 1,
          ownerEmail: 'gaurav@gmail.com',
          encryptedGmailRefreshToken: encrypted,
          gmailHistoryId: '100',
          gmailTokenInvalid: false,
        }),
        updateOwnerSettings,
        fetchFn,
      })
    ).rejects.toThrow('Gmail OAuth refresh failed');

    expect(updateOwnerSettings).toHaveBeenCalledWith({ gmailTokenInvalid: true });
  });

  it('uses incremental history sync, filters noise, skips duplicates, retries failed logs, and persists failures', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const updateOwnerSettings = vi.fn(async () => {});
    const logs = new Map<string, { status: string; applicationId: string | null }>([
      ['gmail_sent:msg-dup', { status: 'processed', applicationId: 'app-1' }],
      ['gmail_sent:msg-retry', { status: 'failed', applicationId: null }],
    ]);
    const upsertedLogs: Array<{
      channel: string;
      externalId: string;
      status: string;
      errorMessage?: string | null;
      rawPayload: Record<string, unknown>;
    }> = [];

    const extractJson = vi.fn(async (_sys: string, userPrompt: string) => {
      if (userPrompt.includes('Failing role')) {
        throw new Error('LLM timeout');
      }
      return sampleExtracted;
    });

    const ingestCandidate = vi.fn(async () => ({ action: 'updated' as const }));

    const fetchFn = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '500' } },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT': {
        status: 200,
        body: {
          history: [
            {
              messagesAdded: [
                { message: { id: 'msg-noise' } },
                { message: { id: 'msg-dup' } },
                { message: { id: 'msg-retry' } },
                { message: { id: 'msg-fail' } },
              ],
            },
          ],
        },
      },
      'messages/msg-noise?format=full': {
        status: 200,
        body: {
          id: 'msg-noise',
          threadId: 'thr-1',
          labelIds: ['SENT'],
          snippet: 'Your Uber receipt',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'gaurav@gmail.com' },
              { name: 'Subject', value: 'Friday trip' },
            ],
          },
        },
      },
      'messages/msg-dup?format=full': {
        status: 200,
        body: {
          id: 'msg-dup',
          threadId: 'thr-2',
          labelIds: ['SENT'],
          snippet: 'Application for Engineer at Vercel',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'recruiting@vercel.com' },
              { name: 'Subject', value: 'Application for Engineer at Vercel' },
            ],
          },
        },
      },
      'messages/msg-retry?format=full': {
        status: 200,
        body: {
          id: 'msg-retry',
          threadId: 'thr-3',
          labelIds: ['SENT'],
          snippet: 'Applying for Backend Engineer at Vercel',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'recruiting@vercel.com' },
              { name: 'Subject', value: 'Applying for Backend Engineer at Vercel' },
            ],
          },
        },
      },
      'messages/msg-fail?format=full': {
        status: 200,
        body: {
          id: 'msg-fail',
          threadId: 'thr-4',
          labelIds: ['SENT'],
          snippet: 'Applying for Failing role',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'cto@acme.io' },
              { name: 'Subject', value: 'Applying for Failing role' },
            ],
          },
        },
      },
    });

    const deps: GmailSyncDeps = {
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '400',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings,
      fetchFn,
      extractJson: extractJson as unknown as GmailSyncDeps['extractJson'],
      ingestCandidate,
      ingestStore: {
        async findIngestionLog(channel, externalId) {
          return logs.get(`${channel}:${externalId}`) ?? null;
        },
        async upsertIngestionLog(entry) {
          upsertedLogs.push(entry);
        },
      },
    };

    const summary = await syncGmailForOwner(deps);

    expect(summary).toEqual({
      inspected: 2,
      processed: 1,
      ignored: 2,
      failed: 1,
    });
    expect(extractJson).toHaveBeenCalledTimes(2);
    expect(ingestCandidate).toHaveBeenCalledTimes(1);
    expect(ingestCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'gmail_sent',
        externalId: 'msg-retry',
        gmailThreadId: 'thr-3',
      })
    );
    expect(upsertedLogs).toHaveLength(1);
    expect(upsertedLogs[0]).toMatchObject({
      channel: 'gmail_sent',
      externalId: 'msg-fail',
      status: 'failed',
      errorMessage: 'LLM timeout',
      rawPayload: expect.objectContaining({
        id: 'msg-fail',
        threadId: 'thr-4',
        subject: 'Applying for Failing role',
      }),
    });
    expect(updateOwnerSettings).toHaveBeenCalledWith({
      gmailTokenInvalid: false,
      lastSyncedAt: expect.any(Date),
    });
  });

  it('ingests sent status updates', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const upsertedLogs: Array<{ channel: string; externalId: string; status: string }> = [];
    const extractJson = vi.fn(async (): Promise<ExtractedApplication> => ({
      ...sampleExtracted,
      intent: 'status_update',
      statusUpdate: 'interview',
      eventType: 'note',
    }));
    const ingestCandidate = vi.fn(async () => ({ action: 'updated' as const }));

    const fetchFn = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '505' } },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT': {
        status: 200,
        body: { history: [{ messagesAdded: [{ message: { id: 'msg-reply' } }] }] },
      },
      'messages/msg-reply?format=full': {
        status: 200,
        body: {
          id: 'msg-reply',
          threadId: 'thr-reply',
          labelIds: ['SENT'],
          snippet: 'Tuesday works for the interview',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'recruiting@vercel.com' },
              { name: 'Subject', value: 'Re: Application for Engineer at Vercel' },
            ],
            body: {
              data: Buffer.from('Tuesday works for the interview. Thanks!').toString('base64url'),
            },
          },
        },
      },
    });

    const summary = await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '400',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings: async () => {},
      fetchFn,
      extractJson: extractJson as unknown as GmailSyncDeps['extractJson'],
      ingestCandidate,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async (entry) => {
          upsertedLogs.push(entry);
        },
        listFailedLogs: async () => [],
      },
    });

    expect(summary).toEqual({ inspected: 1, processed: 1, ignored: 0, failed: 0 });
    expect(ingestCandidate).toHaveBeenCalledTimes(1);
    expect(ingestCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'gmail_sent',
        externalId: 'msg-reply',
        extracted: expect.objectContaining({
          intent: 'status_update',
          statusUpdate: 'interview',
        }),
      })
    );
    expect(upsertedLogs).toEqual([]);
  });

  it('paginates history.list and messages.list via nextPageToken and excludes drafts', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const updateOwnerSettings = vi.fn(async () => {});
    const extractJson = vi.fn(async () => sampleExtracted);
    const ingestCandidate = vi.fn(async () => ({ action: 'created' as const }));

    const histFetch = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '600' } },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT': {
        status: 200,
        body: {
          history: [{ messagesAdded: [{ message: { id: 'msg-p1' } }] }],
          nextPageToken: 'page-2',
        },
      },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT&pageToken=page-2': {
        status: 200,
        body: {
          history: [{ messagesAdded: [{ message: { id: 'msg-p2' } }] }],
        },
      },
      'messages/msg-p1?format=full': {
        status: 200,
        body: {
          id: 'msg-p1',
          threadId: 'thr-p1',
          labelIds: ['SENT'],
          snippet: 'Applying for Engineer role 1',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'recruiting@vercel.com' },
              { name: 'Subject', value: 'Applying for Engineer 1' },
            ],
          },
        },
      },
      'messages/msg-p2?format=full': {
        status: 200,
        body: {
          id: 'msg-p2',
          threadId: 'thr-p2',
          labelIds: ['SENT'],
          snippet: 'Applying for Engineer role 2',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'recruiting@linear.app' },
              { name: 'Subject', value: 'Applying for Engineer 2' },
            ],
          },
        },
      },
    });

    const histSummary = await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '400',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings,
      fetchFn: histFetch,
      extractJson: extractJson as unknown as GmailSyncDeps['extractJson'],
      ingestCandidate,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async () => {},
        listFailedLogs: async () => [],
      },
    });
    expect(histSummary).toEqual({ inspected: 2, processed: 2, ignored: 0, failed: 0 });
    expect(updateOwnerSettings).toHaveBeenCalledWith(
      expect.objectContaining({ gmailHistoryId: '600' })
    );

    const listFetch = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '700' } },
      'messages?q=in%3Asent%20newer_than%3A7d%20-in%3Adrafts&maxResults=100': {
        status: 200,
        body: { messages: [{ id: 'msg-l1' }], nextPageToken: 'm-page-2' },
      },
      'messages?q=in%3Asent%20newer_than%3A7d%20-in%3Adrafts&maxResults=100&pageToken=m-page-2': {
        status: 200,
        body: { messages: [{ id: 'msg-l2' }] },
      },
      'messages/msg-l1?format=full': { status: 404, body: {} },
      'messages/msg-l2?format=full': { status: 410, body: {} },
    });

    const listSummary = await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: null,
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings,
      fetchFn: listFetch,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async () => {},
        listFailedLogs: async () => [],
      },
    });
    expect(listSummary).toEqual({ inspected: 0, processed: 0, ignored: 0, failed: 0 });
    expect(listFetch).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=in%3Asent%20newer_than%3A7d%20-in%3Adrafts&maxResults=100&pageToken=m-page-2',
      expect.anything()
    );
  });

  it('caps history.list and messages.list pagination at 5 pages', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    let listCalls = 0;
    const cappedFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return { ok: true, status: 200, json: async () => ({ access_token: 'access-123' }) } as Response;
      }
      if (url.endsWith('/profile')) {
        return { ok: true, status: 200, json: async () => ({ historyId: '800' }) } as Response;
      }
      if (url.includes('/messages?')) {
        listCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ messages: [], nextPageToken: `tok-${listCalls}` }),
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }) as unknown as typeof fetch;

    await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: null,
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings: async () => {},
      fetchFn: cappedFetch,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async () => {},
        listFailedLogs: async () => [],
      },
    });

    expect(listCalls).toBe(5);
  });

  it('skips 404/410 deleted messages and keeps gmailHistoryId unadvanced on transient 5xx/429 errors', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const updateOwnerSettings = vi.fn(async () => {});

    const fetchFn = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '550' } },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT': {
        status: 200,
        body: {
          history: [
            {
              messagesAdded: [
                { message: { id: 'msg-deleted' } },
                { message: { id: 'msg-503' } },
              ],
            },
          ],
        },
      },
      'messages/msg-deleted?format=full': { status: 404, body: { error: 'Not Found' } },
      'messages/msg-503?format=full': { status: 503, body: { error: 'Unavailable' } },
    });

    const summary = await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '400',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings,
      fetchFn,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async () => {},
        listFailedLogs: async () => [],
      },
    });

    expect(summary).toEqual({ inspected: 0, processed: 0, ignored: 0, failed: 1 });
    expect(updateOwnerSettings).toHaveBeenCalledWith({
      gmailTokenInvalid: false,
      lastSyncedAt: expect.any(Date),
    });
    expect(updateOwnerSettings).not.toHaveBeenCalledWith(
      expect.objectContaining({ gmailHistoryId: '550' })
    );
  });

  it('retries failed Gmail ingestion_logs using rawPayload or re-fetching by externalId', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const updateOwnerSettings = vi.fn(async () => {});
    const extractJson = vi.fn(async () => sampleExtracted);
    const ingestCandidate = vi.fn(async () => ({ action: 'created' as const }));

    const fetchFn = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '510' } },
      'history?startHistoryId=400&historyTypes=messageAdded&labelId=SENT': {
        status: 200,
        body: { history: [] },
      },
      'messages/msg-refetch?format=full': {
        status: 200,
        body: {
          id: 'msg-refetch',
          threadId: 'thr-refetch',
          labelIds: ['SENT'],
          snippet: 'Applying for Frontend role',
          payload: {
            headers: [
              { name: 'From', value: 'gaurav@gmail.com' },
              { name: 'To', value: 'jobs@acme.io' },
              { name: 'Subject', value: 'Application for Frontend' },
            ],
          },
        },
      },
    });

    const summary = await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '400',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings,
      fetchFn,
      extractJson: extractJson as unknown as GmailSyncDeps['extractJson'],
      ingestCandidate,
      ingestStore: {
        findIngestionLog: async () => null,
        upsertIngestionLog: async () => {},
        listFailedLogs: async () => [
          {
            channel: 'gmail_inbox',
            externalId: 'msg-from-payload',
            rawPayload: {
              id: 'msg-from-payload',
              threadId: 'thr-payload',
              subject: 'Interview invite from Linear',
              from: 'recruiting@linear.app',
              to: 'gaurav@gmail.com',
              body: 'We would love to schedule an interview with you.',
            },
          },
          {
            channel: 'gmail_sent',
            externalId: 'msg-refetch',
            rawPayload: {
              id: 'msg-refetch',
              threadId: 'thr-refetch',
              subject: 'Application for Frontend',
            },
          },
        ],
      },
    });

    expect(summary).toEqual({ inspected: 1, processed: 1, ignored: 0, failed: 0 });
    expect(ingestCandidate).toHaveBeenCalledTimes(1);
    expect(ingestCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'gmail_sent',
        externalId: 'msg-refetch',
        gmailThreadId: 'thr-refetch',
      })
    );
    expect(updateOwnerSettings).toHaveBeenCalledWith(
      expect.objectContaining({ gmailHistoryId: '510' })
    );
  });

  it('falls back to newer_than:7d on initial sync and newer_than:2d when history returns 404', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);

    const initialFetch = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '900' } },
      'messages?q=in%3Asent%20newer_than%3A7d%20-in%3Adrafts&maxResults=100': {
        status: 200,
        body: { messages: [] },
      },
    });

    const noopIngestStore: GmailSyncDeps['ingestStore'] = {
      findIngestionLog: async () => null,
      upsertIngestionLog: async () => {},
      listFailedLogs: async () => [],
    };

    await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: null,
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings: async () => {},
      fetchFn: initialFetch,
      ingestStore: noopIngestStore,
    });
    expect(initialFetch).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=in%3Asent%20newer_than%3A7d%20-in%3Adrafts&maxResults=100',
      expect.anything()
    );

    const expiredHistoryFetch = makeGmailFetchMock({
      profile: { status: 200, body: { historyId: '901' } },
      'history?startHistoryId=10&historyTypes=messageAdded&labelId=SENT': {
        status: 404,
        body: { error: 'History id expired' },
      },
      'messages?q=in%3Asent%20newer_than%3A2d%20-in%3Adrafts&maxResults=100': {
        status: 200,
        body: { messages: [] },
      },
    });

    await syncGmailForOwner({
      getOwnerSettings: async () => ({
        id: 1,
        ownerEmail: 'gaurav@gmail.com',
        encryptedGmailRefreshToken: encrypted,
        gmailHistoryId: '10',
        gmailTokenInvalid: false,
      }),
      updateOwnerSettings: async () => {},
      fetchFn: expiredHistoryFetch,
      ingestStore: noopIngestStore,
    });
    expect(expiredHistoryFetch).toHaveBeenCalledWith(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages?q=in%3Asent%20newer_than%3A2d%20-in%3Adrafts&maxResults=100',
      expect.anything()
    );
  });
});

describe('Gmail sync API routes', () => {
  function stubOwnerSettingsDb(encryptedToken: string | null) {
    const setWhereMock = vi.fn(async () => {});
    const setMock = vi.fn(() => ({ where: setWhereMock }));
    mockDbUpdate.mockReturnValue({ set: setMock });

    const selectWhereMock = vi.fn(async () =>
      encryptedToken
        ? [
            {
              id: 1,
              ownerEmail: 'gaurav@gmail.com',
              encryptedGmailRefreshToken: encryptedToken,
              gmailHistoryId: '400',
              gmailTokenInvalid: false,
            },
          ]
        : []
    );
    mockDbSelect.mockReturnValue({
      from: vi.fn((table) => {
        if (table === ownerSettings) {
          return { where: selectWhereMock };
        }
        return {
          where: vi.fn(() => ({
            orderBy: vi.fn(() => ({
              limit: vi.fn(async () => []),
            })),
          })),
        };
      }),
    });

    return { setMock, setWhereMock };
  }

  it('POST /api/cron/gmail-sync rejects unauthorized requests with 401', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-123');
    const res = await cronPost(
      new Request('http://localhost/api/cron/gmail-sync', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong' },
      })
    );
    expect(res.status).toBe(401);
  });

  it('POST /api/cron/gmail-sync returns 200 summary on valid bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-123');
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    const { setMock } = stubOwnerSettingsDb(encrypted);

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'access-123' }),
          text: async () => '',
        } as Response;
      }
      if (url.endsWith('/profile')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ historyId: '405' }),
          text: async () => '',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ history: [] }),
        text: async () => '',
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await cronPost(
      new Request('http://localhost/api/cron/gmail-sync', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-secret-123' },
      })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      inspected: 0,
      processed: 0,
      ignored: 0,
      failed: 0,
    });
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({
        gmailHistoryId: '405',
        gmailTokenInvalid: false,
      })
    );
  });

  it('POST /api/cron/gmail-sync returns 500 JSON when sync fails', async () => {
    vi.stubEnv('CRON_SECRET', 'cron-secret-123');
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    stubOwnerSettingsDb(null);

    const res = await cronPost(
      new Request('http://localhost/api/cron/gmail-sync', {
        method: 'POST',
        headers: { Authorization: 'Bearer cron-secret-123' },
      })
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'Gmail is not connected yet' });
  });

  it('POST /api/sync/gmail requires authenticated owner session', async () => {
    vi.mocked(requireOwnerSession).mockResolvedValueOnce(null);
    const res = await manualSyncPost();
    expect(res.status).toBe(401);
  });

  it('POST /api/sync/gmail returns 200 summary for authenticated owner and 500 on sync error', async () => {
    vi.stubEnv('ENCRYPTION_KEY', TEST_KEY);
    const encrypted = encryptSecret('refresh-token-1', TEST_KEY);
    stubOwnerSettingsDb(encrypted);

    vi.mocked(requireOwnerSession).mockResolvedValueOnce({ email: 'gaurav@gmail.com' });
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ access_token: 'access-123' }),
          text: async () => '',
        } as Response;
      }
      if (url.endsWith('/profile')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ historyId: '410' }),
          text: async () => '',
        } as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ history: [] }),
        text: async () => '',
      } as Response;
    });
    vi.stubGlobal('fetch', fetchMock);

    const okRes = await manualSyncPost();
    expect(okRes.status).toBe(200);
    await expect(okRes.json()).resolves.toEqual({
      inspected: 0,
      processed: 0,
      ignored: 0,
      failed: 0,
    });
    const listCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes('/messages?q=')
    );
    expect(listCall).toBeDefined();
    expect(String(listCall?.[0])).toContain(
      encodeURIComponent('in:sent newer_than:7d -in:drafts')
    );

    vi.mocked(requireOwnerSession).mockResolvedValueOnce({ email: 'gaurav@gmail.com' });
    stubOwnerSettingsDb(null);
    const errRes = await manualSyncPost();
    expect(errRes.status).toBe(500);
    await expect(errRes.json()).resolves.toEqual({ error: 'Gmail is not connected yet' });
  });
});
