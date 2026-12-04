import { extractFallbackRawText, type PageExtractor } from './types';

/** Extracts job posting details from Greenhouse, Lever, and Ashby ATS boards. */
export const extractAts: PageExtractor = (doc, url) => {
  if (!/(greenhouse\.io|lever\.co|ashbyhq\.com)/i.test(url)) return null;
  const roleTitle =
    doc.querySelector('h1, .app-title, .posting-headline h2')?.textContent?.trim() || undefined;
  const companyName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ||
    doc.querySelector('.company-name')?.textContent?.trim() ||
    undefined;

  return {
    url,
    pageTitle: doc.title,
    rawText: extractFallbackRawText(doc, '#content, .posting-page, main', url),
    hints: { companyName, roleTitle, source: 'company_site' },
  };
};
