import { ApplicationStatusSchema, normalizeRoleTitle, RoleCategorySchema } from '@job-tracker/core';
import { asc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';
import { verifyBearerToken } from '@/lib/crypto';

const UuidSchema = z.string().uuid();

const PatchSchema = z.object({
  currentStatus: ApplicationStatusSchema.optional(),
  roleCategory: RoleCategorySchema.optional(),
  roleTitle: z.string().min(1).optional(),
  needsReview: z.boolean().optional(),
});

/** Fetches a single application along with its chronological timeline events. */
export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid application ID' }, { status: 400 });
  }
  const [app] = await db
    .select({
      id: applications.id,
      companyId: applications.companyId,
      companyName: companies.name,
      roleTitle: applications.roleTitle,
      roleCategory: applications.roleCategory,
      source: applications.source,
      appliedAt: applications.appliedAt,
      appliedMonth: applications.appliedMonth,
      currentStatus: applications.currentStatus,
      jobUrl: applications.jobUrl,
      jdRaw: applications.jdRaw,
      jdSummary: applications.jdSummary,
      needsReview: applications.needsReview,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .where(eq(applications.id, id));

  if (!app) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const events = await db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, id))
    .orderBy(asc(applicationEvents.occurredAt));

  return NextResponse.json({ application: app, events });
}

/** Updates application fields (accepted via owner session or INGEST_API_KEY Bearer token). */
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  const hasToken = verifyBearerToken(req.headers.get('authorization'), process.env.INGEST_API_KEY);
  if (!owner && !hasToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await context.params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid application ID' }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const [updated] = await db
    .update(applications)
    .set({
      ...parsed.data,
      ...(parsed.data.roleTitle !== undefined
        ? { normalizedRole: normalizeRoleTitle(parsed.data.roleTitle) }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(applications.id, id))
    .returning();

  if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (parsed.data.currentStatus) {
    await db.insert(applicationEvents).values({
      applicationId: id,
      eventType: 'note',
      occurredAt: new Date(),
      channel: 'manual',
      summary: `Status manually set to ${parsed.data.currentStatus}`,
    });
  }

  return NextResponse.json({ application: updated });
}

/** Deletes an application by ID. */
export async function DELETE(_: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  if (!UuidSchema.safeParse(id).success) {
    return NextResponse.json({ error: 'Invalid application ID' }, { status: 400 });
  }

  await db.delete(applications).where(eq(applications.id, id));
  return NextResponse.json({ deleted: true });
}
