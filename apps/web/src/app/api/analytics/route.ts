import {
  BranchDimensionSchema,
  buildBranchTree,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
  deriveAppliedMonth,
  type BranchDimension,
} from '@job-tracker/core';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';
import { drizzleIngestStore } from '@/lib/ingest-service';

/** Returns KPIs, branch tree, monthly series, source ROI, and Gmail sync status. */
export async function GET(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const rawDims = url.searchParams.get('dimensions');
  let dimensions: BranchDimension[] = ['appliedMonth', 'roleCategory', 'company'];
  if (rawDims) {
    const parsed = rawDims
      .split(',')
      .map((d) => BranchDimensionSchema.safeParse(d.trim()))
      .filter((r) => r.success)
      .map((r) => r.data);
    if (parsed.length > 0) dimensions = parsed;
  }

  const apps = await drizzleIngestStore.listRecentApplications();
  const [settings] = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
  const currentMonth = deriveAppliedMonth(new Date(), process.env.USER_TIMEZONE || 'UTC');

  return NextResponse.json({
    kpis: computeKpiSummary(apps, currentMonth, settings?.monthlyTargetApps ?? 30),
    branchTree: buildBranchTree(apps, dimensions),
    monthlySeries: computeMonthlySeries(apps),
    sourceRoi: computeSourceRoi(apps),
    dimensions,
    reviewCount: apps.filter((a) => a.needsReview).length,
    syncStatus: {
      gmailConnected: Boolean(settings?.encryptedGmailRefreshToken),
      gmailTokenInvalid: settings?.gmailTokenInvalid ?? false,
      lastSyncedAt: settings?.lastSyncedAt ?? null,
    },
  });
}
