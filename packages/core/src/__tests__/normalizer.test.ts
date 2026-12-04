import { describe, expect, it } from 'vitest';
import {
  canonicalizeJobUrl,
  deriveAppliedMonth,
  normalizeCompanyName,
  normalizeRoleTitle,
  tokenJaccardSimilarity,
} from '../normalizer';

describe('normalizer', () => {
  it('normalizes company names by stripping punctuation and legal suffixes', () => {
    expect(normalizeCompanyName('Stripe, Inc.')).toBe('stripe');
    expect(normalizeCompanyName('Vercel HQ')).toBe('vercel');
    expect(normalizeCompanyName('Acme Technologies Ltd.')).toBe('acme');
    expect(normalizeCompanyName('Smith & Wesson Corp')).toBe('smith and wesson');
  });

  it('normalizes role titles by stripping location/work-mode tags', () => {
    expect(normalizeRoleTitle('Senior Frontend Engineer (Remote)')).toBe('senior frontend engineer');
    expect(normalizeRoleTitle('Staff Fullstack Engineer - Hybrid [US]')).toBe('staff fullstack engineer');
  });

  it('canonicalizes job URLs and normalizes LinkedIn currentJobId URLs', () => {
    expect(
      canonicalizeJobUrl('https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4019283745&trk=abc')
    ).toBe('https://www.linkedin.com/jobs/view/4019283745/');

    expect(
      canonicalizeJobUrl('https://boards.greenhouse.io/acme/jobs/12345?utm_source=linkedin&gh_jid=999')
    ).toBe('https://boards.greenhouse.io/acme/jobs/12345?gh_jid=999');
  });

  it('derives YYYY-MM in the requested timezone', () => {
    expect(deriveAppliedMonth('2026-11-30T20:00:00.000Z', 'Asia/Kolkata')).toBe('2026-12');
    expect(deriveAppliedMonth('2026-11-30T20:00:00.000Z', 'UTC')).toBe('2026-11');
  });

  it('computes token Jaccard similarity', () => {
    expect(tokenJaccardSimilarity('senior frontend engineer', 'senior frontend engineer')).toBe(1);
    expect(tokenJaccardSimilarity('frontend engineer', 'senior frontend engineer')).toBeCloseTo(2 / 3);
    expect(tokenJaccardSimilarity('backend engineer', 'product designer')).toBe(0);
  });
});
