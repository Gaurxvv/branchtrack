import {
  canonicalizeJobUrl,
  normalizeCompanyName,
  normalizeRoleTitle,
  tokenJaccardSimilarity,
} from './normalizer';
import type { ApplicationRecord, ApplicationStatus } from './schemas';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const GENERIC_ROLES = new Set([
  'general',
  'general engineering',
  'software engineer',
  'engineering',
  'open application',
  'cold outreach',
]);

/**
 * Monotonic rank for forward-progressing application statuses; terminal/passive states rank 0.
 */
export const STATUS_RANK: Record<ApplicationStatus, number> = {
  applied: 1,
  screening: 2,
  assignment: 3,
  interview: 4,
  offer: 5,
  rejected: 0,
  ghosted: 0,
  withdrawn: 0,
};

/**
 * Resolves the next application status without regressing forward progress or overwriting
 * terminal (`rejected`/`withdrawn`) states unless explicitly triggered manually.
 */
export function resolveNextStatus(
  current: ApplicationStatus,
  incoming: ApplicationStatus | null,
  isManual = false
): ApplicationStatus {
  if (!incoming) return current;
  if (isManual) return incoming;
  if (current === 'rejected' || current === 'withdrawn') return current;
  if (incoming === 'rejected' || incoming === 'withdrawn') return incoming;
  return STATUS_RANK[incoming] > STATUS_RANK[current] ? incoming : current;
}

/**
 * Candidate application payload evaluated against existing records for deduplication.
 */
export interface DedupeCandidate {
  companyName: string;
  companyDomain?: string | null;
  roleTitle: string;
  jobUrl?: string | null;
  gmailThreadId?: string | null;
  occurredAt: Date;
}

/**
 * Result of matching a candidate against existing application records.
 */
export interface DedupeMatchResult {
  match: ApplicationRecord | null;
  reason: 'gmail_thread' | 'job_url' | 'company_role_window' | 'generic_outreach_window' | 'none';
  needsReview: boolean;
}

/**
 * Finds the best matching existing application by Gmail thread, canonical job URL,
 * or normalized company/domain + role similarity within a 30-day (or 3-day generic) window.
 */
export function findMatchingApplication(
  candidate: DedupeCandidate,
  existing: ApplicationRecord[]
): DedupeMatchResult {
  if (candidate.gmailThreadId) {
    const byThread = existing.find((a) => a.gmailThreadId === candidate.gmailThreadId);
    if (byThread) {
      return { match: byThread, reason: 'gmail_thread', needsReview: false };
    }
  }

  if (candidate.jobUrl) {
    const canon = canonicalizeJobUrl(candidate.jobUrl);
    const byUrl = existing.find((a) => a.jobUrl && canonicalizeJobUrl(a.jobUrl) === canon);
    if (byUrl) {
      return { match: byUrl, reason: 'job_url', needsReview: false };
    }
  }

  const normCompany = normalizeCompanyName(candidate.companyName);
  const normRole = normalizeRoleTitle(candidate.roleTitle);
  const candidateDomain = candidate.companyDomain?.toLowerCase() ?? null;

  const sameCompany = existing.filter((a) => {
    const companyMatch = normCompany && a.normalizedCompany === normCompany;
    const domainMatch =
      candidateDomain && a.companyDomain && a.companyDomain.toLowerCase() === candidateDomain;
    return Boolean(companyMatch || domainMatch);
  });

  for (const app of sameCompany) {
    const diffDays = Math.abs(candidate.occurredAt.getTime() - app.appliedAt.getTime()) / MS_PER_DAY;
    if (diffDays > 30) continue;

    if (
      app.normalizedRole === normRole ||
      tokenJaccardSimilarity(app.normalizedRole, normRole) >= 0.75
    ) {
      return { match: app, reason: 'company_role_window', needsReview: false };
    }
  }

  for (const app of sameCompany) {
    const diffDays = Math.abs(candidate.occurredAt.getTime() - app.appliedAt.getTime()) / MS_PER_DAY;
    if (diffDays <= 3 && (GENERIC_ROLES.has(normRole) || GENERIC_ROLES.has(app.normalizedRole))) {
      return { match: app, reason: 'generic_outreach_window', needsReview: true };
    }
  }

  return { match: null, reason: 'none', needsReview: false };
}
