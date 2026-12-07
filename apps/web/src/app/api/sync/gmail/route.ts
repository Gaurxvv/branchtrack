import { NextResponse } from 'next/server';
import { requireOwnerSession } from '@/lib/auth';
import { syncGmailForOwner } from '@/lib/gmail-sync';

/**
 * Authenticated manual trigger endpoint for the owner to run Gmail sync from the dashboard.
 */
export async function POST() {
  const owner = await requireOwnerSession();
  if (!owner) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await syncGmailForOwner({
      ignoreHistory: true,
      queryOverride: 'in:sent newer_than:7d -in:drafts',
      skipFailedRetries: true,
    });
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Sync failed' },
      { status: 500 }
    );
  }
}
