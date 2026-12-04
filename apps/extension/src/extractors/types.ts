import type { CapturePayload } from '@job-tracker/core';

export type PageExtractor = (doc: Document, url: string) => CapturePayload | null;

/**
 * Extracts normalized job description text from `selector`, falling back to
 * document body, title, or URL so `rawText` is never empty.
 */
export function extractFallbackRawText(doc: Document, selector: string, url: string): string {
  const raw =
    doc.querySelector(selector)?.textContent?.trim() ||
    doc.body?.textContent?.trim() ||
    doc.title?.trim() ||
    url;
  return raw.replace(/\s+/g, ' ').trim().slice(0, 12_000);
}
