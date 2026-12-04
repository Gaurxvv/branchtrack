import { NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/crypto';
import { syncGmailForOwner } from '@/lib/gmail-sync';

/**
 * Cron trigger endpoint for scheduled Gmail incremental sync.
 * Validates `Authorization: Bearer <CRON_SECRET>`.
 */
export async function POST(req: Request) {
  if (!verifyBearerToken(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await syncGmailForOwner();
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Sync failed' },
      { status: 500 }
    );
  }
}
