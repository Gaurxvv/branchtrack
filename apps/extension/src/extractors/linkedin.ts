import type { PageExtractor } from './types';

/** Extracts job posting details from LinkedIn job view pages. */
export const extractLinkedIn: PageExtractor = (doc, url) => {
  if (!url.includes('linkedin.com/jobs')) return null;
  const roleTitle =
    doc.querySelector('.job-details-jobs-unified-top-card__job-title, h1')?.textContent?.trim() ??
    undefined;
  const companyName =
    doc
      .querySelector(
        '.job-details-jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name'
      )
      ?.textContent?.trim() ?? undefined;
  const desc =
    doc.querySelector('.jobs-description__content, #job-details, main')?.textContent?.trim() ??
    doc.body.textContent?.trim() ??
    '';

  return {
    url,
    pageTitle: doc.title,
    rawText: desc.replace(/\s+/g, ' ').slice(0, 12_000),
    hints: { companyName, roleTitle, source: 'linkedin' },
  };
};
