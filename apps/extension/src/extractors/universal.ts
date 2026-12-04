import type { CapturePayload } from '@job-tracker/core';

/** Fallback extractor for arbitrary company career pages. */
export function extractUniversal(doc: Document, url: string): CapturePayload {
  const canonical =
    doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || url;
  const companyName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
    undefined;
  const roleTitle = doc.querySelector('h1')?.textContent?.trim() || undefined;
  const raw = (doc.querySelector('main, article')?.textContent ?? doc.body.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12_000);

  return {
    url: canonical,
    pageTitle: doc.title,
    rawText: raw || doc.title || url,
    hints: { companyName, roleTitle, source: 'company_site' },
  };
}
