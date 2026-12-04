import {
  canonicalizeJobUrl,
  deriveAppliedMonth,
  findMatchingApplication,
  normalizeCompanyName,
  normalizeRoleTitle,
  resolveNextStatus,
  type ApplicationRecord,
  type ApplicationStatus,
  type ExtractedApplication,
  type IngestChannel,
  type IngestStatus,
} from '@job-tracker/core';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { applicationEvents, applications, companies, ingestionLogs } from '@/db/schema';

export interface IngestCandidateInput {
  channel: IngestChannel;
  externalId: string;
  extracted: ExtractedApplication;
  jobUrl?: string | null;
  jdRaw?: string | null;
  gmailThreadId?: string | null;
  occurredAt: Date;
  rawPayload: Record<string, unknown>;
}

export interface IngestStore {
  findIngestionLog(
    channel: IngestChannel,
    externalId: string
  ): Promise<{ status: string; applicationId: string | null } | null>;
  upsertIngestionLog(entry: {
    channel: IngestChannel;
    externalId: string;
    status: IngestStatus;
    errorMessage?: string | null;
    applicationId?: string | null;
    rawPayload: Record<string, unknown>;
  }): Promise<void>;
  listRecentApplications(): Promise<ApplicationRecord[]>;
  upsertCompany(input: {
    name: string;
    normalizedName: string;
    domain: string | null;
  }): Promise<{ id: string; name: string; normalizedName: string; domain: string | null }>;
  createApplication(input: {
    companyId: string;
    companyName: string;
    normalizedCompany: string;
    companyDomain: string | null;
    roleTitle: string;
    normalizedRole: string;
    roleCategory: ApplicationRecord['roleCategory'];
    source: ApplicationRecord['source'];
    appliedAt: Date;
    appliedMonth: string;
    currentStatus: ApplicationStatus;
    jobUrl: string | null;
    jdRaw: string | null;
    jdSummary: ExtractedApplication['jdSummary'];
    gmailThreadId: string | null;
    needsReview: boolean;
    confidence: number;
  }): Promise<ApplicationRecord>;
  updateApplication(
    id: string,
    patch: Partial<{
      currentStatus: ApplicationStatus;
      jobUrl: string | null;
      jdRaw: string | null;
      jdSummary: ExtractedApplication['jdSummary'];
      gmailThreadId: string | null;
      needsReview: boolean;
    }>
  ): Promise<ApplicationRecord>;
  addEvent(input: {
    applicationId: string;
    eventType: ExtractedApplication['eventType'];
    occurredAt: Date;
    channel: IngestChannel;
    externalRef: string;
    summary: string;
  }): Promise<void>;
}

const applicationRecordSelection = {
  id: applications.id,
  companyId: applications.companyId,
  companyName: companies.name,
  normalizedCompany: companies.normalizedName,
  companyDomain: companies.domain,
  roleTitle: applications.roleTitle,
  normalizedRole: applications.normalizedRole,
  roleCategory: applications.roleCategory,
  source: applications.source,
  appliedAt: applications.appliedAt,
  appliedMonth: applications.appliedMonth,
  currentStatus: applications.currentStatus,
  jobUrl: applications.jobUrl,
  gmailThreadId: applications.gmailThreadId,
  needsReview: applications.needsReview,
};

export const drizzleIngestStore: IngestStore = {
  async findIngestionLog(channel, externalId) {
    const rows = await db
      .select({ status: ingestionLogs.status, applicationId: ingestionLogs.applicationId })
      .from(ingestionLogs)
      .where(and(eq(ingestionLogs.channel, channel), eq(ingestionLogs.externalId, externalId)));
    return rows[0] ?? null;
  },
  async upsertIngestionLog(entry) {
    await db
      .insert(ingestionLogs)
      .values({
        channel: entry.channel,
        externalId: entry.externalId,
        status: entry.status,
        errorMessage: entry.errorMessage ?? null,
        applicationId: entry.applicationId ?? null,
        rawPayload: entry.rawPayload,
      })
      .onConflictDoUpdate({
        target: [ingestionLogs.channel, ingestionLogs.externalId],
        set: {
          status: entry.status,
          errorMessage: entry.errorMessage ?? null,
          applicationId: entry.applicationId ?? null,
          rawPayload: entry.rawPayload,
        },
      });
  },
  async listRecentApplications() {
    return db
      .select(applicationRecordSelection)
      .from(applications)
      .innerJoin(companies, eq(applications.companyId, companies.id))
      .orderBy(desc(applications.appliedAt));
  },
  async upsertCompany({ name, normalizedName, domain }) {
    const existing = await db
      .select()
      .from(companies)
      .where(eq(companies.normalizedName, normalizedName));
    if (existing[0]) return existing[0];
    const [inserted] = await db
      .insert(companies)
      .values({ name, normalizedName, domain })
      .returning();
    return inserted;
  },
  async createApplication(input) {
    const [inserted] = await db
      .insert(applications)
      .values({
        companyId: input.companyId,
        roleTitle: input.roleTitle,
        normalizedRole: input.normalizedRole,
        roleCategory: input.roleCategory,
        source: input.source,
        appliedAt: input.appliedAt,
        appliedMonth: input.appliedMonth,
        currentStatus: input.currentStatus,
        jobUrl: input.jobUrl,
        jdRaw: input.jdRaw,
        jdSummary: input.jdSummary,
        gmailThreadId: input.gmailThreadId,
        needsReview: input.needsReview,
        confidence: input.confidence,
      })
      .returning();

    return {
      id: inserted.id,
      companyId: inserted.companyId,
      companyName: input.companyName,
      normalizedCompany: input.normalizedCompany,
      companyDomain: input.companyDomain,
      roleTitle: inserted.roleTitle,
      normalizedRole: inserted.normalizedRole,
      roleCategory: inserted.roleCategory,
      source: inserted.source,
      appliedAt: inserted.appliedAt,
      appliedMonth: inserted.appliedMonth,
      currentStatus: inserted.currentStatus,
      jobUrl: inserted.jobUrl,
      gmailThreadId: inserted.gmailThreadId,
      needsReview: inserted.needsReview,
    };
  },
  async updateApplication(id, patch) {
    await db
      .update(applications)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(applications.id, id));
    const rows = await db
      .select(applicationRecordSelection)
      .from(applications)
      .innerJoin(companies, eq(applications.companyId, companies.id))
      .where(eq(applications.id, id));
    return rows[0]!;
  },
  async addEvent(input) {
    await db.insert(applicationEvents).values({
      applicationId: input.applicationId,
      eventType: input.eventType,
      occurredAt: input.occurredAt,
      channel: input.channel,
      externalRef: input.externalRef,
      summary: input.summary,
    });
  },
};

export interface IngestResult {
  action: 'created' | 'updated' | 'ignored' | 'duplicate_ignored';
  application?: ApplicationRecord;
}

/**
 * Idempotently ingests an extracted job candidate, deduplicating against existing
 * applications, preserving monotonic status transitions, and recording audit logs/events.
 */
export async function processIngestCandidate(
  input: IngestCandidateInput,
  store: IngestStore = drizzleIngestStore
): Promise<IngestResult> {
  const existingLog = await store.findIngestionLog(input.channel, input.externalId);
  if (existingLog && existingLog.status !== 'failed') {
    return { action: 'duplicate_ignored' };
  }

  const { extracted } = input;
  if (!extracted.isJobRelated || extracted.intent === 'noise') {
    await store.upsertIngestionLog({
      channel: input.channel,
      externalId: input.externalId,
      status: 'ignored',
      rawPayload: input.rawPayload,
    });
    return { action: 'ignored' };
  }

  const normalizedCompany = normalizeCompanyName(extracted.companyName) || 'unknown';
  const normalizedRole = normalizeRoleTitle(extracted.roleTitle) || 'unknown';
  const canonUrl = input.jobUrl ? canonicalizeJobUrl(input.jobUrl) : null;
  const recentApps = await store.listRecentApplications();

  const dedupe = findMatchingApplication(
    {
      companyName: extracted.companyName,
      companyDomain: extracted.companyDomain,
      roleTitle: extracted.roleTitle,
      jobUrl: canonUrl,
      gmailThreadId: input.gmailThreadId,
      occurredAt: input.occurredAt,
    },
    recentApps
  );

  const lowConfidence = extracted.confidence < 0.75 || dedupe.needsReview;
  const logStatus: IngestStatus = lowConfidence ? 'needs_review' : 'processed';

  if (dedupe.match) {
    const nextStatus = resolveNextStatus(dedupe.match.currentStatus, extracted.statusUpdate);
    const updated = await store.updateApplication(dedupe.match.id, {
      currentStatus: nextStatus,
      jobUrl: dedupe.match.jobUrl ?? canonUrl,
      gmailThreadId: dedupe.match.gmailThreadId ?? input.gmailThreadId ?? null,
      jdRaw: input.jdRaw ?? undefined,
      jdSummary: extracted.jdSummary ?? undefined,
      needsReview: dedupe.match.needsReview || lowConfidence,
    });

    await store.addEvent({
      applicationId: updated.id,
      eventType: extracted.eventType,
      occurredAt: input.occurredAt,
      channel: input.channel,
      externalRef: input.externalId,
      summary: extracted.summary || `Updated via ${input.channel}`,
    });

    await store.upsertIngestionLog({
      channel: input.channel,
      externalId: input.externalId,
      status: logStatus,
      applicationId: updated.id,
      rawPayload: input.rawPayload,
    });

    return { action: 'updated', application: updated };
  }

  const company = await store.upsertCompany({
    name: extracted.companyName,
    normalizedName: normalizedCompany,
    domain: extracted.companyDomain,
  });

  const timeZone = process.env.USER_TIMEZONE || 'UTC';
  const created = await store.createApplication({
    companyId: company.id,
    companyName: company.name,
    normalizedCompany: company.normalizedName,
    companyDomain: company.domain,
    roleTitle: extracted.roleTitle,
    normalizedRole,
    roleCategory: extracted.roleCategory,
    source: extracted.source,
    appliedAt: input.occurredAt,
    appliedMonth: deriveAppliedMonth(input.occurredAt, timeZone),
    currentStatus: extracted.statusUpdate ?? 'applied',
    jobUrl: canonUrl,
    jdRaw: input.jdRaw ?? null,
    jdSummary: extracted.jdSummary,
    gmailThreadId: input.gmailThreadId ?? null,
    needsReview: lowConfidence,
    confidence: extracted.confidence,
  });

  await store.addEvent({
    applicationId: created.id,
    eventType: extracted.eventType,
    occurredAt: input.occurredAt,
    channel: input.channel,
    externalRef: input.externalId,
    summary: extracted.summary || `Captured via ${input.channel}`,
  });

  await store.upsertIngestionLog({
    channel: input.channel,
    externalId: input.externalId,
    status: logStatus,
    applicationId: created.id,
    rawPayload: input.rawPayload,
  });

  return { action: 'created', application: created };
}
