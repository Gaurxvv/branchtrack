import {
  ApplicationSourceSchema,
  ApplicationStatusSchema,
  deriveAppliedMonth,
  normalizeCompanyName,
  normalizeRoleTitle,
  RoleCategorySchema,
} from '@job-tracker/core';
import { desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';
import { drizzleIngestStore } from '@/lib/ingest-service';

const CreateManualSchema = z.object({
  companyName: z.string().min(1),
  roleTitle: z.string().min(1),
  roleCategory: RoleCategorySchema.default('other'),
  source: ApplicationSourceSchema.default('other'),
  currentStatus: ApplicationStatusSchema.default('applied'),
  jobUrl: z.string().url().optional().nullable(),
  appliedAt: z.string().datetime().optional(),
  note: z.string().optional(),
});

/** Lists all job applications joined with company metadata, ordered newest first. */
export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db
    .select({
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
      jdSummary: applications.jdSummary,
      gmailThreadId: applications.gmailThreadId,
      needsReview: applications.needsReview,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .orderBy(desc(applications.appliedAt));

  return NextResponse.json({ applications: rows });
}

/** Creates a manual job application and initial applied timeline event. */
export async function POST(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = CreateManualSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const appliedAt = data.appliedAt ? new Date(data.appliedAt) : new Date();
  const company = await drizzleIngestStore.upsertCompany({
    name: data.companyName,
    normalizedName: normalizeCompanyName(data.companyName) || 'unknown',
    domain: null,
  });

  const created = await drizzleIngestStore.createApplication({
    companyId: company.id,
    companyName: company.name,
    normalizedCompany: company.normalizedName,
    companyDomain: company.domain,
    roleTitle: data.roleTitle,
    normalizedRole: normalizeRoleTitle(data.roleTitle),
    roleCategory: data.roleCategory,
    source: data.source,
    appliedAt,
    appliedMonth: deriveAppliedMonth(appliedAt, process.env.USER_TIMEZONE || 'UTC'),
    currentStatus: data.currentStatus,
    jobUrl: data.jobUrl ?? null,
    jdRaw: null,
    jdSummary: null,
    gmailThreadId: null,
    needsReview: false,
    confidence: 1.0,
  });

  await db.insert(applicationEvents).values({
    applicationId: created.id,
    eventType: 'applied',
    occurredAt: appliedAt,
    channel: 'manual',
    summary: data.note || 'Manually added',
  });

  return NextResponse.json({ application: created }, { status: 201 });
}
