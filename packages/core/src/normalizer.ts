const COMPANY_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'gmbh',
  'technologies',
  'technology',
  'labs',
  'hq',
]);

const TRACKING_PARAM_PREFIXES = ['utm_', 'trk', 'ref', 'trackingid', 'lipi', 'licu', 'eid'];

/**
 * Normalizes a company name by lowercasing, expanding `&`, stripping punctuation,
 * and removing trailing legal/organizational suffixes when multi-word.
 */
export function normalizeCompanyName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return '';
  const tokens = cleaned.split(' ');
  while (tokens.length > 1 && COMPANY_SUFFIXES.has(tokens[tokens.length - 1])) {
    tokens.pop();
  }
  return tokens.join(' ');
}

/**
 * Normalizes a role title by lowercasing and stripping parenthetical, bracketed,
 * and trailing work-mode/location tags.
 */
export function normalizeRoleTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\s*[-–—|]\s*(remote|hybrid|onsite|on-site|us|uk|eu|india)\b/gi, ' ')
    .replace(/[^a-z0-9\s+/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonicalizes a job posting URL by removing hashes, normalizing LinkedIn job IDs,
 * stripping tracking parameters, and sorting remaining query parameters.
 */
export function canonicalizeJobUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return rawUrl.trim();
  }

  url.hash = '';
  const host = url.hostname.toLowerCase();
  if (host.includes('linkedin.com')) {
    const currentJobId = url.searchParams.get('currentJobId');
    if (currentJobId && /^\d+$/.test(currentJobId)) {
      return `https://www.linkedin.com/jobs/view/${currentJobId}/`;
    }
    const viewMatch = url.pathname.match(/\/jobs\/view\/(\d+)/);
    if (viewMatch) {
      return `https://www.linkedin.com/jobs/view/${viewMatch[1]}/`;
    }
  }

  for (const key of Array.from(url.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (TRACKING_PARAM_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
      url.searchParams.delete(key);
    }
  }

  url.searchParams.sort();
  return url.toString();
}

/**
 * Derives a `YYYY-MM` month string from a Date or ISO timestamp in the given IANA timezone.
 */
export function deriveAppliedMonth(date: Date | string, timeZone = 'UTC'): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const effectiveTimeZone = timeZone || 'UTC';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: effectiveTimeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

/**
 * Computes whitespace-token Jaccard similarity in `[0, 1]` between two strings.
 */
export function tokenJaccardSimilarity(a: string, b: string): number {
  const setA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const setB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return 1;
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return intersection / union;
}
