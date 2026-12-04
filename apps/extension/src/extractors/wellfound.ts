import { extractFallbackRawText, type PageExtractor } from './types';

/** Extracts job posting details from Wellfound job pages. */
export const extractWellfound: PageExtractor = (doc, url) => {
  if (!url.includes('wellfound.com')) return null;
  const roleTitle = doc.querySelector('h1, h2')?.textContent?.trim() || undefined;
  const companyName =
    doc.querySelector('[data-test="StartupHeader"] a, header a')?.textContent?.trim() || undefined;

  return {
    url,
    pageTitle: doc.title,
    rawText: extractFallbackRawText(doc, 'main', url),
    hints: { companyName, roleTitle, source: 'wellfound' },
  };
};
