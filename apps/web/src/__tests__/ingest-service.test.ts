import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExtractedApplicationSchema, type ApplicationRecord, type ExtractedApplication, type IngestChannel, type IngestStatus } from '@job-tracker/core';
import { POST as capturePost } from '../app/api/ingest/capture/route';
import { db } from '../db';
import { drizzleIngestStore, processIngestCandidate, type IngestStore } from '../lib/ingest-service';
import { extractStructuredJson } from '../lib/llm';

function makeMemoryStore(
  initialApps: ApplicationRecord[] = [],
  initialLogs: Array<{ channel: IngestChannel; externalId: string; status: IngestStatus; applicationId: string | null }> = []
) {
  const logs = new Map<string, { status: string; applicationId: string | null; rawPayload?: Record<string, unknown> }>();
  const companies = new Map<string, { id: string; name: string; normalizedName: string; domain: string | null }>();
  const apps = [...initialApps];
  const events: Array<{ applicationId: string; eventType: string; summary: string }> = [];

  for (const a of apps) {
    companies.set(a.normalizedCompany, {
      id: a.companyId,
      name: a.companyName,
      normalizedName: a.normalizedCompany,
      domain: a.companyDomain,
    });
  }

  for (const log of initialLogs) {
    logs.set(`${log.channel}:${log.externalId}`, {
      status: log.status,
      applicationId: log.applicationId,
    });
  }

  const store: IngestStore & {
    _events: typeof events;
    _apps: typeof apps;
    _logs: typeof logs;
  } = {
    async findIngestionLog(channel, externalId) {
      return logs.get(`${channel}:${externalId}`) ?? null;
    },
    async upsertIngestionLog(entry) {
      logs.set(`${entry.channel}:${entry.externalId}`, {
        status: entry.status,
        applicationId: entry.applicationId ?? null,
        rawPayload: entry.rawPayload,
      });
    },
    async listRecentApplications() {
      return apps;
    },
    async upsertCompany({ name, normalizedName, domain }) {
      const existing = companies.get(normalizedName);
      if (existing) return existing;
      const created = { id: `comp-${companies.size + 1}`, name, normalizedName, domain: domain ?? null };
      companies.set(normalizedName, created);
      return created;
    },
    async createApplication(data) {
      const created: ApplicationRecord = {
        id: `app-${apps.length + 1}`,
        companyId: data.companyId,
        companyName: data.companyName,
        normalizedCompany: data.normalizedCompany,
        companyDomain: data.companyDomain,
        roleTitle: data.roleTitle,
        normalizedRole: data.normalizedRole,
        roleCategory: data.roleCategory,
        source: data.source,
        appliedAt: data.appliedAt,
        appliedMonth: data.appliedMonth,
        currentStatus: data.currentStatus,
        jobUrl: data.jobUrl,
        gmailThreadId: data.gmailThreadId,
        needsReview: data.needsReview,
      };
      apps.push(created);
      return created;
    },
    async updateApplication(id, patch) {
      const idx = apps.findIndex((a) => a.id === id);
      apps[idx] = { ...apps[idx], ...patch };
      return apps[idx];
    },
    async addEvent(event) {
      events.push({
        applicationId: event.applicationId,
        eventType: event.eventType,
        summary: event.summary,
      });
    },
    _events: events,
    _apps: apps,
    _logs: logs,
  };

  return store;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('processIngestCandidate', () => {
  const extracted: ExtractedApplication = {
    isJobRelated: true,
    intent: 'new_application',
    companyName: 'Vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Senior Frontend Engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    statusUpdate: 'applied',
    eventType: 'applied',
    summary: 'Applied via LinkedIn',
    jdSummary: null,
    confidence: 0.95,
  };

  it('creates a new application and enforces idempotency on repeat externalId', async () => {
    const store = makeMemoryStore();
    const first = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(first.action).toBe('created');

    const second = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(second.action).toBe('duplicate_ignored');
  });

  it('deduplicates a Gmail confirmation against an existing Firefox capture and advances status on interview', async () => {
    const store = makeMemoryStore();
    await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'url-1',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );

    const updated = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-555',
        extracted: {
          ...extracted,
          intent: 'status_update',
          companyName: 'Vercel Inc.',
          statusUpdate: 'interview',
          eventType: 'interview',
          summary: 'Phone screen invite',
        },
        gmailThreadId: 'thr-555',
        occurredAt: new Date('2026-12-04T12:00:00Z'),
        rawPayload: {},
      },
      store
    );

    expect(updated.action).toBe('updated');
    expect(updated.application?.currentStatus).toBe('interview');
  });

  it('ignores noise emails and logs them as ignored', async () => {
    const store = makeMemoryStore();
    const res = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-noise',
        extracted: {
          ...extracted,
          isJobRelated: false,
          intent: 'noise',
        },
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: { subject: '30 new jobs' },
      },
      store
    );

    expect(res.action).toBe('ignored');
    expect(store._apps).toHaveLength(0);
    expect(store._logs.get('gmail_inbox:msg-noise')?.status).toBe('ignored');
  });

  it('retries items whose prior ingestion log status was failed', async () => {
    const store = makeMemoryStore([], [
      { channel: 'gmail_inbox', externalId: 'msg-retry', status: 'failed', applicationId: null },
    ]);

    const res = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-retry',
        extracted,
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: { retry: true },
      },
      store
    );

    expect(res.action).toBe('created');
    expect(store._logs.get('gmail_inbox:msg-retry')?.status).toBe('processed');
  });

  it('never regresses status and preserves terminal rejected status', async () => {
    const store = makeMemoryStore();
    await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'url-1',
        extracted: { ...extracted, statusUpdate: 'interview', eventType: 'interview' },
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );

    const regressionAttempt = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-1',
        extracted: { ...extracted, intent: 'status_update', statusUpdate: 'applied', eventType: 'confirmation' },
        occurredAt: new Date('2026-12-04T11:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(regressionAttempt.application?.currentStatus).toBe('interview');

    const rejectedAttempt = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-2',
        extracted: { ...extracted, intent: 'status_update', statusUpdate: 'rejected', eventType: 'rejection' },
        occurredAt: new Date('2026-12-04T12:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(rejectedAttempt.application?.currentStatus).toBe('rejected');

    const afterRejection = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-3',
        extracted: { ...extracted, intent: 'status_update', statusUpdate: 'offer', eventType: 'offer' },
        occurredAt: new Date('2026-12-04T13:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(afterRejection.application?.currentStatus).toBe('rejected');
  });

  it('derives appliedMonth using USER_TIMEZONE and flags low confidence for review', async () => {
    vi.stubEnv('USER_TIMEZONE', 'America/Los_Angeles');
    const store = makeMemoryStore();
    const res = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'url-tz',
        extracted: { ...extracted, confidence: 0.6 },
        occurredAt: new Date('2026-12-01T03:00:00Z'),
        rawPayload: {},
      },
      store
    );

    expect(res.action).toBe('created');
    expect(res.application?.appliedMonth).toBe('2026-11');
    expect(res.application?.needsReview).toBe(true);
    expect(store._logs.get('firefox_ext:url-tz')?.status).toBe('needs_review');
  });

  it('runs mutation steps inside store.runInTransaction when provided', async () => {
    const store = makeMemoryStore();
    const txCalls: string[] = [];
    store.runInTransaction = vi.fn(async (fn) => {
      txCalls.push('begin');
      const result = await fn(store);
      txCalls.push('commit');
      return result;
    });

    const res = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'url-tx',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/777/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );

    expect(res.action).toBe('created');
    expect(store.runInTransaction).toHaveBeenCalledTimes(1);
    expect(txCalls).toEqual(['begin', 'commit']);
  });
});

describe('drizzleIngestStore atomicity', () => {
  it('upsertCompany uses onConflictDoNothing and falls back to select on conflict', async () => {
    const existingCompany = {
      id: 'comp-existing',
      name: 'Linear',
      normalizedName: 'linear',
      domain: 'linear.app',
      websiteUrl: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const returningMock = vi.fn().mockResolvedValue([]);
    const onConflictDoNothingMock = vi.fn().mockReturnValue({ returning: returningMock });
    const valuesMock = vi.fn().mockReturnValue({ onConflictDoNothing: onConflictDoNothingMock });
    vi.spyOn(db, 'insert').mockReturnValue({ values: valuesMock } as unknown as ReturnType<typeof db.insert>);

    const selectWhereMock = vi.fn().mockResolvedValue([existingCompany]);
    const fromMock = vi.fn().mockReturnValue({ where: selectWhereMock });
    vi.spyOn(db, 'select').mockReturnValue({ from: fromMock } as unknown as ReturnType<typeof db.select>);

    const company = await drizzleIngestStore.upsertCompany({
      name: 'Linear',
      normalizedName: 'linear',
      domain: 'linear.app',
    });

    expect(onConflictDoNothingMock).toHaveBeenCalledTimes(1);
    expect(company).toEqual(existingCompany);
  });

  it('runInTransaction delegates mutations to db.transaction', async () => {
    const txMock = {
      select: vi.fn(),
      insert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    };
    const transactionSpy = vi
      .spyOn(db, 'transaction')
      .mockImplementation(async (cb) => cb(txMock as unknown as Parameters<Parameters<typeof db.transaction>[0]>[0]));

    const result = await drizzleIngestStore.runInTransaction!(async (txStore) => {
      const selectWhereMock = vi.fn().mockResolvedValue([]);
      txMock.select.mockReturnValue({ from: vi.fn().mockReturnValue({ where: selectWhereMock }) });
      const existing = await txStore.findIngestionLog('firefox_ext', 'ext-1');
      return existing;
    });

    expect(transactionSpy).toHaveBeenCalledTimes(1);
    expect(txMock.select).toHaveBeenCalledTimes(1);
    expect(result).toBeNull();
  });

  it('listFailedLogs queries failed rows capped by limit', async () => {
    const failedRows = [
      { channel: 'gmail_inbox' as const, externalId: 'msg-1', rawPayload: { id: 'msg-1' } },
    ];
    const limitMock = vi.fn().mockResolvedValue(failedRows);
    const orderByMock = vi.fn().mockReturnValue({ limit: limitMock });
    const whereMock = vi.fn().mockReturnValue({ orderBy: orderByMock });
    const fromMock = vi.fn().mockReturnValue({ where: whereMock });
    vi.spyOn(db, 'select').mockReturnValue({ from: fromMock } as unknown as ReturnType<typeof db.select>);

    const rows = await drizzleIngestStore.listFailedLogs(['gmail_inbox', 'gmail_sent'], 20);
    expect(limitMock).toHaveBeenCalledWith(20);
    expect(rows).toEqual(failedRows);
  });
});

describe('extractStructuredJson', () => {
  it('throws when LLM_API_KEY is not configured', async () => {
    vi.stubEnv('LLM_API_KEY', '');
    await expect(
      extractStructuredJson('sys', 'user', ExtractedApplicationSchema)
    ).rejects.toThrow('LLM_API_KEY is not configured');
  });

  it('calls Gemini by default and validates output against Zod schema', async () => {
    vi.stubEnv('LLM_PROVIDER', 'gemini');
    vi.stubEnv('LLM_API_KEY', 'test-gemini-key');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    isJobRelated: true,
                    intent: 'new_application',
                    companyName: 'Linear',
                    roleTitle: 'Frontend Engineer',
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const parsed = await extractStructuredJson('sys', 'user', ExtractedApplicationSchema);
    expect(parsed.companyName).toBe('Linear');
    expect(parsed.source).toBe('other');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('generativelanguage.googleapis.com');
  });

  it('calls OpenAI when LLM_PROVIDER=openai', async () => {
    vi.stubEnv('LLM_PROVIDER', 'openai');
    vi.stubEnv('LLM_API_KEY', 'test-openai-key');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                isJobRelated: true,
                intent: 'new_application',
                companyName: 'Stripe',
                roleTitle: 'Backend Engineer',
              }),
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const parsed = await extractStructuredJson('sys', 'user', ExtractedApplicationSchema);
    expect(parsed.companyName).toBe('Stripe');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/chat/completions',
      expect.objectContaining({ method: 'POST' })
    );
  });
});

describe('POST /api/ingest/capture', () => {
  it('returns 401 when bearer authorization is missing or invalid', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    const req = new Request('http://localhost/api/ingest/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      body: JSON.stringify({ url: 'https://example.com/job', rawText: 'Engineer' }),
    });
    const res = await capturePost(req);
    expect(res.status).toBe(401);
  });

  it('returns 400 when payload fails CapturePayloadSchema validation', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    const req = new Request('http://localhost/api/ingest/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
      body: JSON.stringify({ url: 'not-a-url', rawText: '' }),
    });
    const res = await capturePost(req);
    expect(res.status).toBe(400);
  });

  it('returns 200 on valid capture, applies hints.source override, uses canonUrl as externalId, and skips LLM on duplicate URL', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    vi.stubEnv('LLM_PROVIDER', 'gemini');
    vi.stubEnv('LLM_API_KEY', 'test-gemini-key');

    const memStore = makeMemoryStore();
    vi.spyOn(drizzleIngestStore, 'runInTransaction').mockImplementation(async (fn) =>
      fn(drizzleIngestStore)
    );
    vi.spyOn(drizzleIngestStore, 'findIngestionLog').mockImplementation((c, e) => memStore.findIngestionLog(c, e));
    const upsertLogSpy = vi.spyOn(drizzleIngestStore, 'upsertIngestionLog').mockImplementation((entry) => memStore.upsertIngestionLog(entry));
    vi.spyOn(drizzleIngestStore, 'listRecentApplications').mockImplementation(() => memStore.listRecentApplications());
    vi.spyOn(drizzleIngestStore, 'upsertCompany').mockImplementation((c) => memStore.upsertCompany(c));
    vi.spyOn(drizzleIngestStore, 'createApplication').mockImplementation((a) => memStore.createApplication(a));
    vi.spyOn(drizzleIngestStore, 'updateApplication').mockImplementation((id, p) => memStore.updateApplication(id, p));
    vi.spyOn(drizzleIngestStore, 'addEvent').mockImplementation((ev) => memStore.addEvent(ev));

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    isJobRelated: true,
                    intent: 'new_application',
                    companyName: 'Vercel',
                    companyDomain: 'vercel.com',
                    roleTitle: 'Senior Frontend Engineer',
                    roleCategory: 'frontend',
                    source: 'other',
                    statusUpdate: 'applied',
                    eventType: 'applied',
                    summary: 'Captured JD',
                    jdSummary: null,
                    confidence: 0.95,
                  }),
                },
              ],
            },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const payload = {
      url: 'https://www.linkedin.com/jobs/view/999/?trk=abc',
      pageTitle: 'Senior Frontend Engineer | Vercel',
      rawText: 'We are hiring a Senior Frontend Engineer at Vercel.',
      hints: { source: 'linkedin' as const },
    };

    const firstRes = await capturePost(
      new Request('http://localhost/api/ingest/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
        body: JSON.stringify(payload),
      })
    );
    expect(firstRes.status).toBe(200);
    const firstJson = await firstRes.json();
    expect(firstJson.action).toBe('created');
    expect(firstJson.application.source).toBe('linkedin');
    expect(firstJson.application.jobUrl).toBe('https://www.linkedin.com/jobs/view/999/');
    expect(upsertLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        status: 'processed',
      })
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const dupRes = await capturePost(
      new Request('http://localhost/api/ingest/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
        body: JSON.stringify(payload),
      })
    );
    expect(dupRes.status).toBe(200);
    const dupJson = await dupRes.json();
    expect(dupJson).toEqual({ action: 'duplicate_ignored' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns 500 and persists failed ingestion log with rawPayload when extraction fails', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    vi.stubEnv('LLM_PROVIDER', 'gemini');
    vi.stubEnv('LLM_API_KEY', 'test-gemini-key');

    vi.spyOn(drizzleIngestStore, 'findIngestionLog').mockResolvedValue(null);
    const upsertLogSpy = vi.spyOn(drizzleIngestStore, 'upsertIngestionLog').mockResolvedValue(undefined);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        text: async () => 'Bad Gateway',
      })
    );

    const payload = {
      url: 'https://www.linkedin.com/jobs/view/999/?trk=abc',
      pageTitle: 'Role',
      rawText: 'Some job description text.',
    };

    const res = await capturePost(
      new Request('http://localhost/api/ingest/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
        body: JSON.stringify(payload),
      })
    );

    expect(res.status).toBe(500);
    expect(upsertLogSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        status: 'failed',
        errorMessage: expect.stringContaining('502'),
        rawPayload: expect.objectContaining({
          url: payload.url,
          rawText: payload.rawText,
        }),
      })
    );
  });

  it('still returns 500 JSON when failure logging itself throws', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    vi.stubEnv('LLM_PROVIDER', 'gemini');
    vi.stubEnv('LLM_API_KEY', 'test-gemini-key');

    vi.spyOn(drizzleIngestStore, 'findIngestionLog').mockResolvedValue(null);
    vi.spyOn(drizzleIngestStore, 'upsertIngestionLog').mockRejectedValue(new Error('DB down'));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'LLM failure',
      })
    );

    const res = await capturePost(
      new Request('http://localhost/api/ingest/capture', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
        body: JSON.stringify({
          url: 'https://example.com/jobs/1',
          rawText: 'Some job description text.',
        }),
      })
    );

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain('500');
  });
});
