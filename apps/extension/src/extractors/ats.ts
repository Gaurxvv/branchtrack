import type { PageExtractor } from './types';

/** Extracts job posting details from Greenhouse, Lever, and Ashby ATS boards. */
export const extractAts: PageExtractor = (doc, url) => {
  if (!/(greenhouse\.io|lever\.co|ashbyhq\.com)/i.test(url)) return null;
  const roleTitle = doc.querySelector('h1, .app-title, .posting-headline h2')?.textContent?.trim();
  const companyName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ??
    doc.querySelector('.company-name')?.textContent?.trim() ??
    undefined;
  const desc = (
    doc.querySelector('#content, .posting-page, main')?.textContent ??
    doc.body.textContent ??
    ''
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12_000);

  return {
    url,
    pageTitle: doc.title,
    rawText: desc,
    hints: { companyName, roleTitle: roleTitle || undefined, source: 'company_site' },
  };
};
