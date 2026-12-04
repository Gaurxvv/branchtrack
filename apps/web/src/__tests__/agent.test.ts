import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApplicationRecord } from '@job-tracker/core';

const {
  mockDbSelect,
  mockDbInsert,
  mockDbUpdate,
  mockDbDelete,
  mockDbTransaction,
  mockRequireOwnerSession,
  mockFetchReadablePageText,
  mockExtractStructuredJson,
} = vi.hoisted(() => ({
  mockDbSelect: vi.fn(),
  mockDbInsert: vi.fn(),
  mockDbUpdate: vi.fn(),
  mockDbDelete: vi.fn(),
  mockDbTransaction: vi.fn(),
  mockRequireOwnerSession: vi.fn(),
  mockFetchReadablePageText: vi.fn(),
  mockExtractStructuredJson: vi.fn(),
}));

vi.mock('@/db', () => ({
  db: {
    select: mockDbSelect,
    insert: mockDbInsert,
    update: mockDbUpdate,
    delete: mockDbDelete,
    transaction: mockDbTransaction,
  },
}));

vi.mock('@/lib/auth', () => ({
  requireOwnerSession: mockRequireOwnerSession,
}));

vi.mock('@/lib/ssrf', () => ({
  fetchReadablePageText: mockFetchReadablePageText,
}));

vi.mock('@/lib/llm', () => ({
  extractStructuredJson: mockExtractStructuredJson,
}));

import { GET as analyticsGet } from '../app/api/analytics/route';
import { GET as appDetailGet, PATCH as appDetailPatch, DELETE as appDetailDelete } from '../app/api/applications/[id]/route';
import { POST as appEventsPost } from '../app/api/applications/[id]/events/route';
import { GET as appsGet, POST as appsPost } from '../app/api/applications/route';
import { POST as agentPost } from '../app/api/ingest/agent/route';
import { GET as reviewGet, POST as reviewPost } from '../app/api/review/route';
import { detectAgentIntent, extractFirstUrl, runAgentAction } from '../lib/agent';
import { drizzleIngestStore } from '../lib/ingest-service';

function makeAppRecord(overrides: Partial<ApplicationRecord> = {}): ApplicationRecord {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    companyId: '22222222-2222-4222-8222-222222222222',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Senior Frontend Engineer',
    normalizedRole: 'senior frontend engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    appliedAt: new Date('2026-12-02T12:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'interview',
    jobUrl: 'https://vercel.com/careers/fe',
    gmailThreadId: null,
    needsReview: false,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  mockDbSelect.mockReset();
  mockDbInsert.mockReset();
  mockDbUpdate.mockReset();
  mockDbDelete.mockReset();
  mockDbTransaction.mockReset();
  mockRequireOwnerSession.mockReset();
  mockFetchReadablePageText.mockReset();
  mockExtractStructuredJson.mockReset();
});

describe('agent helpers', () => {
  it('extracts first HTTP(S) URL from pasted text', () => {
    expect(extractFirstUrl('Check this out https://linear.app/careers/frontend thanks')).toBe(
      'https://linear.app/careers/frontend'
    );
    expect(extractFirstUrl('Applied via cold email to CTO at Acme')).toBeNull();
  });

  it('classifies analytics questions vs ingest payloads', () => {
    expect(detectAgentIntent('How many companies did I apply to in December?', 'auto')).toBe('ask');
    expect(detectAgentIntent('What roles had the best response rate?', 'auto')).toBe('ask');
    expect(detectAgentIntent('Cold emailed Sarah at Stripe for Staff Frontend', 'auto')).toBe(
      'ingest'
    );
    expect(detectAgentIntent('https://jobs.lever.co/vercel/123', 'auto')).toBe('ingest');
    expect(detectAgentIntent('How many apps?', 'ingest')).toBe('ingest');
    expect(detectAgentIntent('https://linear.app/careers', 'ask')).toBe('ask');
  });
});

describe('runAgentAction', () => {
  it('answers analytics questions using recent applications in ask mode', async () => {
    vi.spyOn(drizzleIngestStore, 'listRecentApplications').mockResolvedValue([makeAppRecord()]);
    mockExtractStructuredJson.mockResolvedValue({ answer: 'You applied to 1 company: Vercel.' });

    const res = await runAgentAction('How many companies did I apply to?', 'auto');
    expect(res).toEqual({ type: 'answer', answer: 'You applied to 1 company: Vercel.' });
    expect(mockExtractStructuredJson).toHaveBeenCalledTimes(1);
    const [, userPrompt] = mockExtractStructuredJson.mock.calls[0]!;
    expect(userPrompt).toContain('Vercel');
  });

  it('returns blocked_url when fetched URL is protected', async () => {
    mockFetchReadablePageText.mockResolvedValue({
      ok: false,
      blocked: true,
      reason: 'Site returned HTTP 403 (login wall or bot protection)',
    });

    const res = await runAgentAction('https://www.linkedin.com/jobs/view/12345', 'auto');
    expect(res.type).toBe('blocked_url');
    if (res.type === 'blocked_url') {
      expect(res.message).toContain('Firefox extension');
    }
    expect(mockExtractStructuredJson).not.toHaveBeenCalled();
  });

  it('fetches URL, extracts application, and ingests via agent_paste', async () => {
    mockFetchReadablePageText.mockResolvedValue({
      ok: true,
      title: 'Staff Frontend - Linear',
      text: 'Linear is hiring a Staff Frontend Engineer to build fast UI.',
    });
    mockExtractStructuredJson.mockResolvedValue({
      isJobRelated: true,
      intent: 'new_application',
      companyName: 'Linear',
      companyDomain: 'linear.app',
      roleTitle: 'Staff Frontend Engineer',
      roleCategory: 'frontend',
      source: 'company_site',
      statusUpdate: 'applied',
      eventType: 'applied',
      summary: 'Captured from Linear careers',
      jdSummary: null,
      confidence: 0.95,
    });

    vi.spyOn(drizzleIngestStore, 'runInTransaction').mockImplementation(async (fn) =>
      fn(drizzleIngestStore)
    );
    vi.spyOn(drizzleIngestStore, 'findIngestionLog').mockResolvedValue(null);
    vi.spyOn(drizzleIngestStore, 'listRecentApplications').mockResolvedValue([]);
    vi.spyOn(drizzleIngestStore, 'upsertCompany').mockResolvedValue({
      id: 'comp-1',
      name: 'Linear',
      normalizedName: 'linear',
      domain: 'linear.app',
    });
    vi.spyOn(drizzleIngestStore, 'createApplication').mockResolvedValue(
      makeAppRecord({ id: 'app-linear', companyName: 'Linear', roleTitle: 'Staff Frontend Engineer' })
    );
    vi.spyOn(drizzleIngestStore, 'addEvent').mockResolvedValue(undefined);
    const logSpy = vi.spyOn(drizzleIngestStore, 'upsertIngestionLog').mockResolvedValue(undefined);

    const res = await runAgentAction('https://linear.app/careers/frontend', 'auto');
    expect(res.type).toBe('ingest');
    if (res.type === 'ingest') {
      expect(res.action).toBe('created');
      expect(res.application?.companyName).toBe('Linear');
    }
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'agent_paste',
        externalId: 'https://linear.app/careers/frontend',
        status: 'processed',
      })
    );
  });

  it('persists failed ingestion log with rawPayload when agent extraction throws', async () => {
    mockExtractStructuredJson.mockRejectedValue(new Error('LLM timeout'));
    const logSpy = vi.spyOn(drizzleIngestStore, 'upsertIngestionLog').mockResolvedValue(undefined);

    await expect(
      runAgentAction('Cold emailed founder@acme.io for Staff Frontend role', 'ingest')
    ).rejects.toThrow('LLM timeout');

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: 'agent_paste',
        externalId: expect.stringMatching(/^agent:/),
        status: 'failed',
        errorMessage: 'LLM timeout',
        rawPayload: {
          input: 'Cold emailed founder@acme.io for Staff Frontend role',
          url: null,
        },
      })
    );
  });
});

describe('POST /api/ingest/agent', () => {
  it('returns 401 when neither owner session nor valid bearer token is provided', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    mockRequireOwnerSession.mockResolvedValue(null);

    const res = await agentPost(
      new Request('http://localhost/api/ingest/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
        body: JSON.stringify({ input: 'How many apps?' }),
      })
    );
    expect(res.status).toBe(401);
  });

  it('accepts bearer token and returns 200', async () => {
    vi.stubEnv('INGEST_API_KEY', 'secret-token');
    mockRequireOwnerSession.mockResolvedValue(null);
    vi.spyOn(drizzleIngestStore, 'listRecentApplications').mockResolvedValue([]);
    mockExtractStructuredJson.mockResolvedValue({ answer: '0 applications.' });

    const res = await agentPost(
      new Request('http://localhost/api/ingest/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-token' },
        body: JSON.stringify({ input: 'How many apps?', mode: 'ask' }),
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ type: 'answer', answer: '0 applications.' });
  });
});

describe('/api/applications & /api/applications/[id]', () => {
  it('lists applications for owner session', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });
    const orderByMock = vi.fn().mockResolvedValue([makeAppRecord()]);
    const innerJoinMock = vi.fn().mockReturnValue({ orderBy: orderByMock });
    const fromMock = vi.fn().mockReturnValue({ innerJoin: innerJoinMock });
    mockDbSelect.mockReturnValue({ from: fromMock });

    const res = await appsGet();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.applications).toHaveLength(1);
  });

  it('creates manual application with source default "other" and USER_TIMEZONE appliedMonth', async () => {
    vi.stubEnv('USER_TIMEZONE', 'America/Los_Angeles');
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });

    vi.spyOn(drizzleIngestStore, 'upsertCompany').mockResolvedValue({
      id: 'comp-1',
      name: 'Stripe',
      normalizedName: 'stripe',
      domain: null,
    });
    const createSpy = vi.spyOn(drizzleIngestStore, 'createApplication').mockImplementation(async (input) => ({
      id: 'app-new',
      companyId: input.companyId,
      companyName: input.companyName,
      normalizedCompany: input.normalizedCompany,
      companyDomain: input.companyDomain,
      roleTitle: input.roleTitle,
      normalizedRole: input.normalizedRole,
      roleCategory: input.roleCategory,
      source: input.source,
      appliedAt: input.appliedAt,
      appliedMonth: input.appliedMonth,
      currentStatus: input.currentStatus,
      jobUrl: input.jobUrl,
      gmailThreadId: input.gmailThreadId,
      needsReview: input.needsReview,
    }));
    const valuesMock = vi.fn().mockResolvedValue(undefined);
    mockDbInsert.mockReturnValue({ values: valuesMock });

    const res = await appsPost(
      new Request('http://localhost/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Stripe',
          roleTitle: 'Staff Engineer (Remote)',
          appliedAt: '2026-12-01T03:00:00Z',
        }),
      })
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.application.source).toBe('other');
    expect(json.application.appliedMonth).toBe('2026-11');
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'other',
        normalizedRole: 'staff engineer',
        appliedMonth: '2026-11',
      })
    );
  });

  it('PATCH /api/applications/[id] accepts Bearer token and updates normalizedRole when roleTitle is provided', async () => {
    vi.stubEnv('INGEST_API_KEY', 'ext-key');
    mockRequireOwnerSession.mockResolvedValue(null);

    const returningMock = vi.fn().mockResolvedValue([
      makeAppRecord({
        roleTitle: 'Principal Frontend Engineer (Remote)',
        normalizedRole: 'principal frontend engineer',
        roleCategory: 'frontend',
        currentStatus: 'screening',
      }),
    ]);
    const whereMock = vi.fn().mockReturnValue({ returning: returningMock });
    const setMock = vi.fn().mockReturnValue({ where: whereMock });
    mockDbUpdate.mockReturnValue({ set: setMock });

    const valuesMock = vi.fn().mockResolvedValue(undefined);
    mockDbInsert.mockReturnValue({ values: valuesMock });

    const res = await appDetailPatch(
      new Request('http://localhost/api/applications/11111111-1111-4111-8111-111111111111', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ext-key' },
        body: JSON.stringify({
          roleTitle: 'Principal Frontend Engineer (Remote)',
          roleCategory: 'frontend',
          currentStatus: 'screening',
        }),
      }),
      { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) }
    );

    expect(res.status).toBe(200);
    expect(setMock).toHaveBeenCalledWith(
      expect.objectContaining({
        roleTitle: 'Principal Frontend Engineer (Remote)',
        normalizedRole: 'principal frontend engineer',
        roleCategory: 'frontend',
        currentStatus: 'screening',
        updatedAt: expect.any(Date),
      })
    );
    expect(valuesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        applicationId: '11111111-1111-4111-8111-111111111111',
        eventType: 'note',
        summary: 'Status manually set to screening',
      })
    );
  });

  it('PATCH /api/applications/[id] rejects unauthorized requests', async () => {
    vi.stubEnv('INGEST_API_KEY', 'ext-key');
    mockRequireOwnerSession.mockResolvedValue(null);

    const res = await appDetailPatch(
      new Request('http://localhost/api/applications/11111111-1111-4111-8111-111111111111', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentStatus: 'interview' }),
      }),
      { params: Promise.resolve({ id: '11111111-1111-4111-8111-111111111111' }) }
    );
    expect(res.status).toBe(401);
  });

  it('GET / PATCH / DELETE / POST events reject non-UUID id with 400', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });

    const getRes = await appDetailGet(new Request('http://localhost/api/applications/not-a-uuid'), {
      params: Promise.resolve({ id: 'not-a-uuid' }),
    });
    expect(getRes.status).toBe(400);

    const patchRes = await appDetailPatch(
      new Request('http://localhost/api/applications/not-a-uuid', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentStatus: 'interview' }),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(patchRes.status).toBe(400);

    const deleteRes = await appDetailDelete(
      new Request('http://localhost/api/applications/not-a-uuid'),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(deleteRes.status).toBe(400);

    const eventRes = await appEventsPost(
      new Request('http://localhost/api/applications/not-a-uuid/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: 'Followed up' }),
      }),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(eventRes.status).toBe(400);
    expect(mockDbSelect).not.toHaveBeenCalled();
    expect(mockDbUpdate).not.toHaveBeenCalled();
    expect(mockDbDelete).not.toHaveBeenCalled();
    expect(mockDbInsert).not.toHaveBeenCalled();
  });

  it('POST /api/applications/[id]/events returns 404 when parent application does not exist', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });
    const missingId = '33333333-3333-4333-8333-333333333333';

    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([]),
      }),
    });

    const evRes = await appEventsPost(
      new Request(`http://localhost/api/applications/${missingId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: 'Followed up' }),
      }),
      { params: Promise.resolve({ id: missingId }) }
    );
    expect(evRes.status).toBe(404);
    expect(mockDbInsert).not.toHaveBeenCalled();
  });

  it('GET / DELETE / POST events on /api/applications/[id] work for owner session', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });
    const appId = '11111111-1111-4111-8111-111111111111';
    const missingId = '33333333-3333-4333-8333-333333333333';

    // GET 404 when missing
    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        innerJoin: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([]),
        }),
      }),
    });
    const notFoundRes = await appDetailGet(
      new Request(`http://localhost/api/applications/${missingId}`),
      { params: Promise.resolve({ id: missingId }) }
    );
    expect(notFoundRes.status).toBe(404);

    // POST /events verifies parent exists then returns 201
    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([{ id: appId }]),
      }),
    });
    mockDbInsert.mockReturnValueOnce({
      values: vi.fn().mockReturnValue({
        returning: vi.fn().mockResolvedValue([{ id: 'ev-1', eventType: 'note', summary: 'Followed up' }]),
      }),
    });
    const evRes = await appEventsPost(
      new Request(`http://localhost/api/applications/${appId}/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ summary: 'Followed up' }),
      }),
      { params: Promise.resolve({ id: appId }) }
    );
    expect(evRes.status).toBe(201);

    // DELETE returns { deleted: true }
    mockDbDelete.mockReturnValueOnce({ where: vi.fn().mockResolvedValue(undefined) });
    const delRes = await appDetailDelete(
      new Request(`http://localhost/api/applications/${appId}`),
      { params: Promise.resolve({ id: appId }) }
    );
    expect(delRes.status).toBe(200);
    expect(await delRes.json()).toEqual({ deleted: true });
  });
});

describe('/api/analytics & /api/review', () => {
  it('GET /api/analytics computes KPIs, branchTree, monthlySeries, sourceRoi, reviewCount, and syncStatus', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });
    vi.spyOn(drizzleIngestStore, 'listRecentApplications').mockResolvedValue([
      makeAppRecord(),
      makeAppRecord({
        id: '33333333-3333-4333-8333-333333333333',
        needsReview: true,
      }),
    ]);
    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockResolvedValue([
          {
            id: 1,
            ownerEmail: 'owner@example.com',
            encryptedGmailRefreshToken: 'enc',
            gmailTokenInvalid: false,
            lastSyncedAt: new Date('2026-12-04T08:00:00Z'),
            monthlyTargetApps: 45,
          },
        ]),
      }),
    });

    const res = await analyticsGet(
      new Request('http://localhost/api/analytics?dimensions=source,company')
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.dimensions).toEqual(['source', 'company']);
    expect(json.kpis.monthlyTarget).toBe(45);
    expect(json.reviewCount).toBe(1);
    expect(json.syncStatus.gmailConnected).toBe(true);
    expect(json.branchTree[0].dimension).toBe('source');
  });

  it('GET and POST /api/review list flagged items and handle confirm/merge', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });

    mockDbSelect.mockReturnValueOnce({
      from: vi.fn().mockReturnValue({
        innerJoin: vi.fn().mockReturnValue({
          where: vi.fn().mockResolvedValue([{ id: '11111111-1111-4111-8111-111111111111' }]),
        }),
      }),
    });
    const listRes = await reviewGet();
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).items).toHaveLength(1);

    // Reject merge without mergeIntoId
    const badMergeRes = await reviewPost(
      new Request('http://localhost/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: '11111111-1111-4111-8111-111111111111',
          action: 'merge',
        }),
      })
    );
    expect(badMergeRes.status).toBe(400);

    // Confirm action updates needsReview to false
    const setMock = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    mockDbUpdate.mockReturnValueOnce({ set: setMock });
    const confirmRes = await reviewPost(
      new Request('http://localhost/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: '11111111-1111-4111-8111-111111111111',
          action: 'confirm',
        }),
      })
    );
    expect(confirmRes.status).toBe(200);
    expect(setMock).toHaveBeenCalledWith(expect.objectContaining({ needsReview: false }));
  });

  it('POST /api/review merge checks target existence and runs transactionally', async () => {
    mockRequireOwnerSession.mockResolvedValue({ email: 'owner@example.com' });
    const sourceId = '11111111-1111-4111-8111-111111111111';
    const targetId = '22222222-2222-4222-8222-222222222222';

    // Missing target returns 404 without mutating events or deleting source
    const txUpdateMissing = vi.fn();
    const txDeleteMissing = vi.fn();
    mockDbTransaction.mockImplementationOnce(async (cb) =>
      cb({
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([]),
          }),
        }),
        update: txUpdateMissing,
        delete: txDeleteMissing,
      })
    );

    const missingTargetRes = await reviewPost(
      new Request('http://localhost/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: sourceId,
          action: 'merge',
          mergeIntoId: targetId,
        }),
      })
    );
    expect(missingTargetRes.status).toBe(404);
    expect(txUpdateMissing).not.toHaveBeenCalled();
    expect(txDeleteMissing).not.toHaveBeenCalled();

    // Valid target moves events and deletes source inside transaction
    const txSetMock = vi.fn().mockReturnValue({ where: vi.fn().mockResolvedValue(undefined) });
    const txDeleteWhereMock = vi.fn().mockResolvedValue(undefined);
    mockDbTransaction.mockImplementationOnce(async (cb) =>
      cb({
        select: vi.fn().mockReturnValue({
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockResolvedValue([{ id: targetId }]),
          }),
        }),
        update: vi.fn().mockReturnValue({ set: txSetMock }),
        delete: vi.fn().mockReturnValue({ where: txDeleteWhereMock }),
      })
    );

    const mergeRes = await reviewPost(
      new Request('http://localhost/api/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          applicationId: sourceId,
          action: 'merge',
          mergeIntoId: targetId,
        }),
      })
    );
    expect(mergeRes.status).toBe(200);
    expect(await mergeRes.json()).toEqual({ ok: true });
    expect(txSetMock).toHaveBeenCalledWith({ applicationId: targetId });
    expect(txDeleteWhereMock).toHaveBeenCalledTimes(1);
  });
});
