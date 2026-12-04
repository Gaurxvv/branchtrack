import type { PageExtractor } from './types';

/** Extracts job posting details from Wellfound job pages. */
export const extractWellfound: PageExtractor = (doc, url) => {
  if (!url.includes('wellfound.com')) return null;
  const roleTitle = doc.querySelector('h1, h2')?.textContent?.trim() ?? undefined;
  const companyName =
    doc.querySelector('[data-test="StartupHeader"] a, header a')?.textContent?.trim() ?? undefined;
  const desc = (doc.querySelector('main')?.textContent ?? doc.body.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12_000);

  return {
    url,
    pageTitle: doc.title,
    rawText: desc,
    hints: { companyName, roleTitle, source: 'wellfound' },
  };
};
