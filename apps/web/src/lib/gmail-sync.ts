import {
  buildEmailPromptInput,
  EMAIL_EXTRACTION_SYSTEM_PROMPT,
  ExtractedApplicationSchema,
  shouldInspectInboxEmail,
  shouldInspectSentEmail,
} from '@job-tracker/core';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { decryptSecret } from './crypto';
import { drizzleIngestStore, processIngestCandidate, type IngestStore } from './ingest-service';
import { extractStructuredJson } from './llm';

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
  ingestStore?: Pick<IngestStore, 'findIngestionLog' | 'upsertIngestionLog'>;
  fetchFn?: typeof fetch;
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
  });
  if (!res.ok) return { status: res.status };
  return { status: res.status, data: (await res.json()) as T };
}

/**
 * Incrementally syncs the owner's Gmail inbox and sent messages using Gmail History API
 * with automatic fallback to `newer_than:2d` (expired historyId) or `newer_than:60d` (initial sync).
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

  const messageIds = new Set<string>();
  let usedHistory = false;

  if (settings.gmailHistoryId) {
    const hist = await gmailFetch<{
      history?: Array<{ messagesAdded?: Array<{ message: { id: string } }> }>;
    }>(
      accessToken,
      `history?startHistoryId=${encodeURIComponent(settings.gmailHistoryId)}&historyTypes=messageAdded`,
      fetchFn
    );

    if (hist.status === 200 && hist.data) {
      usedHistory = true;
      for (const h of hist.data.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          messageIds.add(added.message.id);
        }
      }
    }
  }

  if (!usedHistory) {
    const query = settings.gmailHistoryId ? 'newer_than:2d' : 'newer_than:60d';
    const list = await gmailFetch<{ messages?: Array<{ id: string }> }>(
      accessToken,
      `messages?q=${encodeURIComponent(query)}&maxResults=100`,
      fetchFn
    );
    if (list.status >= 400) {
      throw new Error(`Gmail messages list failed with status ${list.status}`);
    }
    for (const m of list.data?.messages ?? []) {
      messageIds.add(m.id);
    }
  }

  let inspected = 0;
  let processed = 0;
  let ignored = 0;
  let failed = 0;

  for (const id of messageIds) {
    const msgRes = await gmailFetch<GmailMessagePayload>(
      accessToken,
      `messages/${id}?format=full`,
      fetchFn
    );
    if (!msgRes.data) continue;

    const parsed = parseGmailMessage(msgRes.data);
    const channel = parsed.direction === 'sent' ? 'gmail_sent' : 'gmail_inbox';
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
      hasResumeAttachment: parsed.hasResumeAttachment,
      isCalendarReply: parsed.isCalendarReply,
    };

    const shouldInspect =
      parsed.direction === 'sent'
        ? shouldInspectSentEmail(envelope)
        : shouldInspectInboxEmail(envelope);

    if (!shouldInspect) {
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
    const rawPayload = {
      id: parsed.id,
      threadId: parsed.threadId,
      subject: parsed.subject,
      from: parsed.from,
      to: parsed.to,
    };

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
      const result = await ingestCandidate({
        channel,
        externalId: parsed.id,
        extracted,
        gmailThreadId: parsed.threadId,
        occurredAt: parsed.occurredAt,
        rawPayload,
      });
      if (result.action === 'ignored' || result.action === 'duplicate_ignored') {
        ignored += 1;
      } else {
        processed += 1;
      }
    } catch (err) {
      failed += 1;
      await ingestStore.upsertIngestionLog({
        channel,
        externalId: parsed.id,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Extraction failed',
        rawPayload,
      });
    }
  }

  await updateSettings({
    gmailHistoryId: latestHistoryId ?? settings.gmailHistoryId,
    lastSyncedAt: new Date(),
    gmailTokenInvalid: false,
  });

  return { inspected, processed, ignored, failed };
}
