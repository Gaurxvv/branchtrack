import {
  buildJdPromptInput,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
  deriveAppliedMonth,
  ExtractedApplicationSchema,
  JD_EXTRACTION_SYSTEM_PROMPT,
  type ApplicationRecord,
} from '@job-tracker/core';
import crypto from 'node:crypto';
import { z } from 'zod';
import { drizzleIngestStore, processIngestCandidate } from './ingest-service';
import { extractStructuredJson } from './llm';
import { fetchReadablePageText } from './ssrf';

/** Extracts the first HTTP/HTTPS URL from free-form pasted text, or returns null. */
export function extractFirstUrl(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  return match ? match[0] : null;
}

/** Classifies whether an agent input is an analytics question or an application ingest payload. */
export function detectAgentIntent(
  input: string,
  mode: 'auto' | 'ingest' | 'ask'
): 'ingest' | 'ask' {
  if (mode === 'ingest' || mode === 'ask') return mode;
  const trimmed = input.trim();
  if (extractFirstUrl(trimmed)) return 'ingest';
  if (
    trimmed.length < 240 &&
    (/^(how many|which|what|show|list|compare|count)\b/i.test(trimmed) || trimmed.endsWith('?'))
  ) {
    return 'ask';
  }
  return 'ingest';
}

const AnswerSchema = z.object({
  answer: z.string(),
});

/** Runs the AI capture/Q&A agent for a user prompt in auto, ingest, or ask mode. */
export async function runAgentAction(input: string, mode: 'auto' | 'ingest' | 'ask') {
  const intent = detectAgentIntent(input, mode);

  if (intent === 'ask') {
    const apps: ApplicationRecord[] = await drizzleIngestStore.listRecentApplications();
    const currentMonth = deriveAppliedMonth(new Date(), process.env.USER_TIMEZONE || 'UTC');
    const summary = {
      kpis: computeKpiSummary(apps, currentMonth, 30),
      monthly: computeMonthlySeries(apps),
      sourceRoi: computeSourceRoi(apps),
      recentApplications: apps.slice(0, 60).map((a) => ({
        company: a.companyName,
        role: a.roleTitle,
        roleCategory: a.roleCategory,
        source: a.source,
        month: a.appliedMonth,
        status: a.currentStatus,
      })),
    };

    const result = await extractStructuredJson(
      'Answer the user question accurately using ONLY the provided job tracker JSON analytics. Return JSON {"answer": string}.',
      `Question: ${input}\n\nTracker Data:\n${JSON.stringify(summary)}`,
      AnswerSchema
    );

    return { type: 'answer' as const, answer: result.answer };
  }

  const url = extractFirstUrl(input);
  let rawText = input;
  let pageTitle: string | null = null;

  if (url && input.replace(url, '').trim().length < 40) {
    const fetched = await fetchReadablePageText(url);
    if (!fetched.ok) {
      if (fetched.blocked) {
        return {
          type: 'blocked_url' as const,
          message: `This site blocked automated fetching (${fetched.reason}). Use the Firefox extension on the open tab or paste the JD text directly.`,
        };
      }
      return {
        type: 'error' as const,
        message: `Could not fetch URL: ${fetched.reason}`,
      };
    }
    rawText = fetched.text;
    pageTitle = fetched.title;
  }

  const hash = crypto.createHash('sha256').update(url ?? rawText).digest('hex').slice(0, 24);
  const externalId = url ?? `agent:${hash}`;
  const rawPayload = { input, url };

  try {
    const extracted = await extractStructuredJson(
      JD_EXTRACTION_SYSTEM_PROMPT,
      buildJdPromptInput(url, pageTitle, rawText),
      ExtractedApplicationSchema
    );

    const result = await processIngestCandidate({
      channel: 'agent_paste',
      externalId,
      extracted,
      jobUrl: url,
      jdRaw: rawText,
      occurredAt: new Date(),
      rawPayload,
    });

    return { type: 'ingest' as const, ...result };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Agent ingest failed';
    try {
      await drizzleIngestStore.upsertIngestionLog({
        channel: 'agent_paste',
        externalId,
        status: 'failed',
        errorMessage,
        rawPayload,
      });
    } catch {
      // Best-effort failure logging so DB issues do not mask the original error.
    }
    throw err;
  }
}
