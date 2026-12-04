import { AgentRequestSchema } from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { runAgentAction } from '@/lib/agent';
import { requireOwnerSession } from '@/lib/auth';
import { verifyBearerToken } from '@/lib/crypto';

/** Handles agent capture and natural-language analytics Q&A requests. */
export async function POST(req: Request) {
  const session = await requireOwnerSession();
  const hasToken = verifyBearerToken(req.headers.get('authorization'), process.env.INGEST_API_KEY);
  if (!session && !hasToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = AgentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await runAgentAction(parsed.data.input, parsed.data.mode);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Agent request failed' },
      { status: 500 }
    );
  }
}
