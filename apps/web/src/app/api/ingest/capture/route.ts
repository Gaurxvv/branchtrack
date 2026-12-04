import {
  buildJdPromptInput,
  canonicalizeJobUrl,
  CapturePayloadSchema,
  ExtractedApplicationSchema,
  JD_EXTRACTION_SYSTEM_PROMPT,
} from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/crypto';
import { drizzleIngestStore, processIngestCandidate } from '@/lib/ingest-service';
import { extractStructuredJson } from '@/lib/llm';

/**
 * Ingests a job posting captured by the browser extension after verifying the Bearer API key.
 */
export async function POST(req: Request) {
  if (!verifyBearerToken(req.headers.get('authorization'), process.env.INGEST_API_KEY)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CapturePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const payload = parsed.data;
  const canonUrl = canonicalizeJobUrl(payload.url);

  try {
    const existingLog = await drizzleIngestStore.findIngestionLog('firefox_ext', canonUrl);
    if (existingLog && existingLog.status !== 'failed') {
      return NextResponse.json({ action: 'duplicate_ignored' });
    }

    const promptInput = [
      buildJdPromptInput(canonUrl, payload.pageTitle, payload.rawText),
      payload.hints ? `DOM Hints: ${JSON.stringify(payload.hints)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const extracted = await extractStructuredJson(
      JD_EXTRACTION_SYSTEM_PROMPT,
      promptInput,
      ExtractedApplicationSchema
    );

    const result = await processIngestCandidate({
      channel: 'firefox_ext',
      externalId: canonUrl,
      extracted: {
        ...extracted,
        source: payload.hints?.source ?? extracted.source,
      },
      jobUrl: canonUrl,
      jdRaw: payload.rawText,
      occurredAt: new Date(),
      rawPayload: payload,
    });

    return NextResponse.json(result);
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Capture failed';
    try {
      await drizzleIngestStore.upsertIngestionLog({
        channel: 'firefox_ext',
        externalId: canonUrl,
        status: 'failed',
        errorMessage,
        rawPayload: payload,
      });
    } catch {
      // Best-effort failure logging so a DB error never masks the HTTP 500 response.
    }
    return NextResponse.json({ error: errorMessage }, { status: 500 });
  }
}
