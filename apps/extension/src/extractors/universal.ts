import type { CapturePayload } from '@job-tracker/core';
import { extractFallbackRawText } from './types';

/** Fallback extractor for arbitrary company career pages. */
export function extractUniversal(doc: Document, url: string): CapturePayload {
  const canonicalHref = doc.querySelector('link[rel="canonical"]')?.getAttribute('href')?.trim();
  let canonical = url;
  if (canonicalHref) {
    try {
      const resolved = new URL(canonicalHref, url);
      if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
        canonical = resolved.toString();
      }
    } catch {
      canonical = url;
    }
  }

  const companyName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
    undefined;
  const roleTitle = doc.querySelector('h1')?.textContent?.trim() || undefined;
  const selected = doc.getSelection?.()?.toString().trim();
  const rawText = selected
    ? selected.replace(/\s+/g, ' ').trim().slice(0, 12_000)
    : extractFallbackRawText(doc, 'main, article', url);

  return {
    url: canonical,
    pageTitle: doc.title,
    rawText,
    hints: { companyName, roleTitle, source: 'company_site' },
  };
}
