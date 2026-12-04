import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

const ReviewActionSchema = z.object({
  applicationId: z.string().uuid(),
  action: z.enum(['confirm', 'dismiss', 'merge']),
  mergeIntoId: z.string().uuid().optional(),
});

/** Lists applications flagged for manual review. */
export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db
    .select({
      id: applications.id,
      companyName: companies.name,
      roleTitle: applications.roleTitle,
      roleCategory: applications.roleCategory,
      source: applications.source,
      appliedMonth: applications.appliedMonth,
      currentStatus: applications.currentStatus,
      confidence: applications.confidence,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .where(eq(applications.needsReview, true));

  return NextResponse.json({ items: rows });
}

/** Confirms, dismisses, or merges a flagged review item into an existing application. */
export async function POST(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = ReviewActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { applicationId, action, mergeIntoId } = parsed.data;
  if (action === 'merge') {
    if (!mergeIntoId || mergeIntoId === applicationId) {
      return NextResponse.json(
        { error: 'mergeIntoId must be a different valid application UUID' },
        { status: 400 }
      );
    }
  }

  if (action === 'confirm') {
    await db
      .update(applications)
      .set({ needsReview: false, updatedAt: new Date() })
      .where(eq(applications.id, applicationId));
  } else if (action === 'dismiss') {
    await db.delete(applications).where(eq(applications.id, applicationId));
  } else if (action === 'merge' && mergeIntoId) {
    const merged = await db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: applications.id })
        .from(applications)
        .where(eq(applications.id, mergeIntoId));
      if (!target) return false;

      await tx
        .update(applicationEvents)
        .set({ applicationId: mergeIntoId })
        .where(eq(applicationEvents.applicationId, applicationId));
      await tx.delete(applications).where(eq(applications.id, applicationId));
      return true;
    });

    if (!merged) {
      return NextResponse.json({ error: 'Target application not found' }, { status: 404 });
    }
  }

  return NextResponse.json({ ok: true });
}
