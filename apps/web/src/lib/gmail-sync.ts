import {
  buildEmailPromptInput,
  EMAIL_EXTRACTION_SYSTEM_PROMPT,
  ExtractedApplicationSchema,
  shouldInspectSentEmail,
} from '@job-tracker/core';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { decryptSecret } from './crypto';
import { drizzleIngestStore, processIngestCandidate, type IngestStore } from './ingest-service';
import { extractStructuredJson } from './llm';

const MAX_LIST_PAGES = 5;
const MAX_MESSAGES_PER_RUN = 500;
const MAX_FAILED_RETRY_PER_RUN = 20;

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

export interface GmailMessagePayload {
  id: string;
  threadId: string;
  internalDate?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
    body?: { data?: string };
    parts?: GmailPart[];
  };
}

export interface ParsedGmailMessage {
  id: string;
  threadId: string;
  direction: 'inbox' | 'sent';
  from: string;
  to: string;
  subject: string;
  snippet: string;
  body: string;
  hasResumeAttachment: boolean;
  isCalendarReply: boolean;
  occurredAt: Date;
}

export interface OwnerSettingsRecord {
  id: number;
  ownerEmail: string;
  encryptedGmailRefreshToken: string | null;
  gmailHistoryId: string | null;
  gmailTokenInvalid: boolean;
}

export interface GmailSyncDeps {
  getOwnerSettings?: () => Promise<OwnerSettingsRecord | null>;
  updateOwnerSettings?: (
    patch: Partial<{
      gmailHistoryId: string | null;
      lastSyncedAt: Date;
      gmailTokenInvalid: boolean;
    }>
  ) => Promise<void>;
  decrypt?: (payload: string, keyHex: string) => string;
  extractJson?: typeof extractStructuredJson;
  ingestCandidate?: typeof processIngestCandidate;
  ingestStore?: Pick<IngestStore, 'findIngestionLog' | 'upsertIngestionLog' | 'listFailedLogs'>;
  fetchFn?: typeof fetch;
  /** Overrides the sent-only Gmail search query and forces list mode (skips History API). */
  queryOverride?: string;
  /** Ignores the stored historyId and always lists messages via the search query. */
  ignoreHistory?: boolean;
  /** Skips retrying older failed ingestion logs from previous runs. */
  skipFailedRetries?: boolean;
}

function collectParts(part?: GmailPart): {
  text: string;
  hasResume: boolean;
  isCalendarReply: boolean;
} {
  if (!part) return { text: '', hasResume: false, isCalendarReply: false };
  let text = '';
  let hasResume = Boolean(part.filename && /\.(pdf|docx?)$/i.test(part.filename));
  let isCalendarReply =
    part.mimeType === 'text/calendar' || Boolean(part.filename && /\.ics$/i.test(part.filename));

  if (part.mimeType === 'text/plain' && part.body?.data) {
    text += Buffer.from(part.body.data, 'base64url').toString('utf8') + '\n';
  }
  for (const child of part.parts ?? []) {
    const sub = collectParts(child);
    text += sub.text;
    hasResume = hasResume || sub.hasResume;
    isCalendarReply = isCalendarReply || sub.isCalendarReply;
  }
  return { text, hasResume, isCalendarReply };
}

/**
 * Normalizes a raw Gmail API message resource into headers, direction, decoded plain-text
 * body (falling back to snippet), resume/calendar attachment flags, and timestamp.
 */
export function parseGmailMessage(msg: GmailMessagePayload): ParsedGmailMessage {
  const headers = msg.payload?.headers ?? [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

  const labelIds = msg.labelIds ?? [];
  const direction: 'inbox' | 'sent' = labelIds.includes('SENT') ? 'sent' : 'inbox';

  let body = '';
  let hasResumeAttachment = false;
  let isCalendarReply = false;
  if (msg.payload?.body?.data) {
    body = Buffer.from(msg.payload.body.data, 'base64url').toString('utf8');
  }
  for (const part of msg.payload?.parts ?? []) {
    const collected = collectParts(part);
    body += collected.text;
    hasResumeAttachment = hasResumeAttachment || collected.hasResume;
    isCalendarReply = isCalendarReply || collected.isCalendarReply;
  }

  const timestamp = msg.internalDate ? Number(msg.internalDate) : Number.NaN;

  return {
    id: msg.id,
    threadId: msg.threadId,
    direction,
    from: getHeader('From'),
    to: getHeader('To'),
    subject: getHeader('Subject'),
    snippet: msg.snippet ?? '',
    body: body.trim() || msg.snippet || '',
    hasResumeAttachment,
    isCalendarReply,
    occurredAt: Number.isFinite(timestamp) ? new Date(timestamp) : new Date(),
  };
}

async function exchangeRefreshTokenForAccessToken(
  refreshToken: string,
  markTokenInvalid: () => Promise<void>,
  fetchFn: typeof fetch
): Promise<string> {
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    signal: AbortSignal.timeout(25_000),
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    if (res.status === 400 || res.status === 401 || text.includes('invalid_grant')) {
      await markTokenInvalid();
    }
    throw new Error(`Gmail OAuth refresh failed: ${text}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

async function gmailFetch<T>(
  accessToken: string,
  path: string,
  fetchFn: typeof fetch
): Promise<{ status: number; data?: T }> {
  const res = await fetchFn(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    const deadline = Date.now() + 240_000;

  try {
      await res.body?.cancel();
    } catch {
      // Ignore stream cancellation errors in mocked or closed responses.
    }
    return { status: res.status };
  }
  return { status: res.status, data: (await res.json()) as T };
}

function buildRawPayload(parsed: ParsedGmailMessage): Record<string, unknown> {
  return {
    id: parsed.id,
    threadId: parsed.threadId,
    direction: parsed.direction,
    subject: parsed.subject,
    from: parsed.from,
    to: parsed.to,
    snippet: parsed.snippet,
    body: parsed.body.slice(0, 6000),
    occurredAt: parsed.occurredAt.toISOString(),
  };
}

function parseMessageFromFailedLog(
  rawPayload: Record<string, unknown> | null,
  channel: 'gmail_inbox' | 'gmail_sent',
  externalId: string
): ParsedGmailMessage | null {
  if (!rawPayload) return null;
  const body = typeof rawPayload.body === 'string' ? rawPayload.body.trim() : '';
  const subject = typeof rawPayload.subject === 'string' ? rawPayload.subject : '';
  const from = typeof rawPayload.from === 'string' ? rawPayload.from : '';
  const to = typeof rawPayload.to === 'string' ? rawPayload.to : '';
  if (!body || (!subject && !from)) return null;

  const occurredAtRaw =
    typeof rawPayload.occurredAt === 'string' ? new Date(rawPayload.occurredAt) : null;
  return {
    id: typeof rawPayload.id === 'string' ? rawPayload.id : externalId,
    threadId: typeof rawPayload.threadId === 'string' ? rawPayload.threadId : externalId,
    direction: channel === 'gmail_sent' ? 'sent' : 'inbox',
    from,
    to,
    subject,
    snippet: typeof rawPayload.snippet === 'string' ? rawPayload.snippet : '',
    body,
    hasResumeAttachment: false,
    isCalendarReply: false,
    occurredAt:
      occurredAtRaw && Number.isFinite(occurredAtRaw.getTime()) ? occurredAtRaw : new Date(),
  };
}

async function extractAndIngestParsedMessage(args: {
  parsed: ParsedGmailMessage;
  channel: 'gmail_inbox' | 'gmail_sent';
  extractJson: typeof extractStructuredJson;
  ingestCandidate: typeof processIngestCandidate;
  ingestStore: Pick<IngestStore, 'upsertIngestionLog'>;
}): Promise<'processed' | 'ignored' | 'failed'> {
  const { parsed, channel, extractJson, ingestCandidate, ingestStore } = args;
  const rawPayload = buildRawPayload(parsed);

  const deadline = Date.now() + 240_000;

  try {
    const prompt = buildEmailPromptInput(
      parsed.direction,
      parsed.subject,
      parsed.from,
      parsed.to,
      parsed.body
    );
    const extracted = await extractJson(
      EMAIL_EXTRACTION_SYSTEM_PROMPT,
      prompt,
      ExtractedApplicationSchema
    );
    if (
      !extracted.isJobRelated ||
      (extracted.intent !== 'new_application' && extracted.intent !== 'cold_outreach')
    ) {
      await ingestStore.upsertIngestionLog({
        channel,
        externalId: parsed.id,
        status: 'ignored',
        rawPayload,
      });
      return 'ignored';
    }
    const result = await ingestCandidate({
      channel,
      externalId: parsed.id,
      extracted,
      gmailThreadId: parsed.threadId,
      occurredAt: parsed.occurredAt,
      rawPayload,
    });
    return result.action === 'ignored' || result.action === 'duplicate_ignored'
      ? 'ignored'
      : 'processed';
  } catch (err) {
    await ingestStore.upsertIngestionLog({
      channel,
      externalId: parsed.id,
      status: 'failed',
      errorMessage: err instanceof Error ? err.message : 'Extraction failed',
      rawPayload,
    });
    return 'failed';
  }
}

/**
 * Incrementally syncs the owner's Gmail sent mail using the History API, capturing only
 * outbound applications/cold outreach. Falls back to `newer_than:2d` (expired historyId) or
 * `newer_than:7d` (initial sync) sent-only queries, paginated up to 5 pages / 500 messages.
 */
export async function syncGmailForOwner(deps?: GmailSyncDeps): Promise<{
  inspected: number;
  processed: number;
  ignored: number;
  failed: number;
}> {
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const decrypt = deps?.decrypt ?? decryptSecret;
  const extractJson = deps?.extractJson ?? extractStructuredJson;
  const ingestCandidate = deps?.ingestCandidate ?? processIngestCandidate;
  const ingestStore = deps?.ingestStore ?? drizzleIngestStore;
  const queryOverride = deps?.queryOverride;
  const ignoreHistory = deps?.ignoreHistory ?? false;

  const getSettings =
    deps?.getOwnerSettings ??
    (async (): Promise<OwnerSettingsRecord | null> => {
      const [row] = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
      return row ?? null;
    });

  const updateSettings =
    deps?.updateOwnerSettings ??
    (async (
      patch: Partial<{
        gmailHistoryId: string | null;
        lastSyncedAt: Date;
        gmailTokenInvalid: boolean;
      }>
    ) => {
      await db.update(ownerSettings).set(patch).where(eq(ownerSettings.id, 1));
    });

  const settings = await getSettings();
  if (!settings?.encryptedGmailRefreshToken || !process.env.ENCRYPTION_KEY) {
    throw new Error('Gmail is not connected yet');
  }

  const refreshToken = decrypt(settings.encryptedGmailRefreshToken, process.env.ENCRYPTION_KEY);
  const accessToken = await exchangeRefreshTokenForAccessToken(
    refreshToken,
    () => updateSettings({ gmailTokenInvalid: true }),
    fetchFn
  );

  const profileRes = await gmailFetch<{ historyId: string }>(accessToken, 'profile', fetchFn);
  const latestHistoryId = profileRes.data?.historyId ?? settings.gmailHistoryId;

  let inspected = 0;
  let processed = 0;
  let ignored = 0;
  let failed = 0;
  const seenExternalIds = new Set<string>();
  let completed = false;

  const deadline = Date.now() + 240_000;

  try {
    const messageIds = new Set<string>();
    let usedHistory = false;

    if (settings.gmailHistoryId && !ignoreHistory) {
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_LIST_PAGES && messageIds.size < MAX_MESSAGES_PER_RUN; page++) {
        const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const hist = await gmailFetch<{
          history?: Array<{ messagesAdded?: Array<{ message: { id: string } }> }>;
          nextPageToken?: string;
        }>(
          accessToken,
          `history?startHistoryId=${encodeURIComponent(settings.gmailHistoryId)}&historyTypes=messageAdded&labelId=SENT${pageParam}`,
          fetchFn
        );

        if (hist.status === 200 && hist.data) {
          usedHistory = true;
          for (const h of hist.data.history ?? []) {
            for (const added of h.messagesAdded ?? []) {
              if (messageIds.size >= MAX_MESSAGES_PER_RUN) break;
              messageIds.add(added.message.id);
            }
            if (messageIds.size >= MAX_MESSAGES_PER_RUN) break;
          }
          if (!hist.data.nextPageToken || messageIds.size >= MAX_MESSAGES_PER_RUN) break;
          pageToken = hist.data.nextPageToken;
        } else if (hist.status === 404 || hist.status === 410) {
          usedHistory = false;
          messageIds.clear();
          break;
        } else {
          throw new Error(`Gmail history list failed with status ${hist.status}`);
        }
      }
    }

    if (!usedHistory) {
      const query =
        queryOverride ??
        (settings.gmailHistoryId
          ? 'in:sent newer_than:2d -in:drafts'
          : 'in:sent newer_than:7d -in:drafts');
      let pageToken: string | undefined;
      for (let page = 0; page < MAX_LIST_PAGES && messageIds.size < MAX_MESSAGES_PER_RUN; page++) {
        const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const list = await gmailFetch<{
          messages?: Array<{ id: string }>;
          nextPageToken?: string;
        }>(
          accessToken,
          `messages?q=${encodeURIComponent(query)}&maxResults=100${pageParam}`,
          fetchFn
        );
        if (list.status >= 400) {
          throw new Error(`Gmail messages list failed with status ${list.status}`);
        }
        for (const m of list.data?.messages ?? []) {
          if (messageIds.size >= MAX_MESSAGES_PER_RUN) break;
          messageIds.add(m.id);
        }
        if (!list.data?.nextPageToken || messageIds.size >= MAX_MESSAGES_PER_RUN) break;
        pageToken = list.data.nextPageToken;
      }
    }

    for (const id of messageIds) {
      if (Date.now() >= deadline) break;
      seenExternalIds.add(id);
      const msgRes = await gmailFetch<GmailMessagePayload>(
        accessToken,
        `messages/${id}?format=full`,
        fetchFn
      );
      if (msgRes.status === 404 || msgRes.status === 410) {
        continue;
      }
      if (msgRes.status >= 400 || !msgRes.data) {
        failed += 1;
        continue;
      }
      if (msgRes.data.labelIds?.includes('DRAFT')) {
        continue;
      }

      const parsed = parseGmailMessage(msgRes.data);
      if (parsed.direction !== 'sent') {
        ignored += 1;
        continue;
      }
      const channel = 'gmail_sent';
      const envelope = {
        from: parsed.from,
        to: parsed.to
          ? parsed.to
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        subject: parsed.subject,
        snippet: parsed.snippet,
        body: parsed.body,
        hasResumeAttachment: parsed.hasResumeAttachment,
        isCalendarReply: parsed.isCalendarReply,
      };

      if (!shouldInspectSentEmail(envelope)) {
        ignored += 1;
        continue;
      }

      // Skip already-ingested messages (unless prior attempt failed) before calling the LLM.
      const existingLog = await ingestStore.findIngestionLog(channel, parsed.id);
      if (existingLog && existingLog.status !== 'failed') {
        ignored += 1;
        continue;
      }

      inspected += 1;
      const outcome = await extractAndIngestParsedMessage({
        parsed,
        channel,
        extractJson,
        ingestCandidate,
        ingestStore,
      });
      if (outcome === 'processed') processed += 1;
      else if (outcome === 'ignored') ignored += 1;
      else failed += 1;
    }

    const failedLogs = deps?.skipFailedRetries
      ? []
      : (await ingestStore.listFailedLogs?.(['gmail_sent'], MAX_FAILED_RETRY_PER_RUN)) ?? [];
    for (const log of failedLogs) {
      if (Date.now() >= deadline) break;
      if (log.channel !== 'gmail_sent') continue;
      if (seenExternalIds.has(log.externalId)) continue;
      seenExternalIds.add(log.externalId);

      let parsed = parseMessageFromFailedLog(log.rawPayload, log.channel, log.externalId);
      if (!parsed) {
        const msgRes = await gmailFetch<GmailMessagePayload>(
          accessToken,
          `messages/${log.externalId}?format=full`,
          fetchFn
        );
        if (msgRes.status === 404 || msgRes.status === 410) {
          await ingestStore.upsertIngestionLog({
            channel: log.channel,
            externalId: log.externalId,
            status: 'ignored',
            rawPayload: log.rawPayload ?? {},
          });
          ignored += 1;
          continue;
        }
        if (msgRes.status >= 400 || !msgRes.data) {
          failed += 1;
          continue;
        }
        parsed = parseGmailMessage(msgRes.data);
      }

      inspected += 1;
      const outcome = await extractAndIngestParsedMessage({
        parsed,
        channel: log.channel,
        extractJson,
        ingestCandidate,
        ingestStore,
      });
      if (outcome === 'processed') processed += 1;
      else if (outcome === 'ignored') ignored += 1;
      else failed += 1;
    }

    completed = true;
  } finally {
    const patch: {
      gmailHistoryId?: string | null;
      lastSyncedAt: Date;
      gmailTokenInvalid: boolean;
    } = {
      lastSyncedAt: new Date(),
      gmailTokenInvalid: false,
    };
    if (completed && failed === 0) {
      patch.gmailHistoryId = latestHistoryId ?? settings.gmailHistoryId;
    }

    const deadline = Date.now() + 240_000;

  try {
      await updateSettings(patch);
    } catch (persistErr) {
      console.error('[gmail-sync] Failed to persist sync state:', persistErr);
      if (completed) throw persistErr;
    }
  }

  return { inspected, processed, ignored, failed };
}
