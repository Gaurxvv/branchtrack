# Personal Job Application Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a personal, private web application, shared domain core, and Firefox WebExtension that automatically track job applications across LinkedIn, Wellfound, Gmail (Inbox + Sent), and company websites with interactive branch-structure and monthly analytics.

**Architecture:** A `pnpm` TypeScript monorepo containing `packages/core` (pure domain schemas, normalizers, deduplicator, Gmail pre-filters, and branch-tree aggregators), `apps/web` (Next.js App Router, Drizzle ORM on Postgres, single-owner Google OAuth with encrypted Gmail refresh token, and AI capture/sync endpoints), and `apps/extension` (WXT TypeScript Firefox WebExtension for 1-click DOM capture).

**Tech Stack:** Node.js 26+, pnpm 10+, TypeScript 5.x, Next.js 15 (App Router), Postgres + Drizzle ORM, Auth.js v5 (Google OAuth), Zod, Vitest, `@xyflow/react` + `@dagrejs/dagre`, Recharts, WXT (Firefox WebExtension), `cheerio`.

**Spec:** [docs/superpowers/specs/2026-12-04-job-tracker-design.md](docs/superpowers/specs/2026-12-04-job-tracker-design.md)

## Global Constraints

- Single-owner private web app: Google OAuth must reject any email !== `process.env.ALLOWED_OWNER_EMAIL`; multi-user/SaaS features are out of scope for v1.
- OAuth scope is strictly `https://www.googleapis.com/auth/gmail.readonly` with `access_type=offline`; refresh tokens must be AES-256-GCM encrypted before DB storage.
- `/api/ingest/capture` validates `Authorization: Bearer <token>` against `SHA-256(INGEST_API_KEY)` using `crypto.timingSafeEqual`.
- `/api/ingest/agent` accepts either a valid owner session OR the `INGEST_API_KEY` Bearer token.
- `/api/cron/gmail-sync` validates `Authorization: Bearer <CRON_SECRET>`.
- `applied_month` (`YYYY-MM`) is derived using `process.env.USER_TIMEZONE || 'UTC'`.
- Status transitions never regress (`applied (1) < screening (2) < assignment (3) < interview (4) < offer (5)`); `rejected`/`withdrawn` are terminal unless manually overridden.
- `ingestion_logs` enforces `UNIQUE(channel, external_id)` for idempotency; failed items preserve `raw_payload` for retry.
- Extension targets Firefox (`manifest_version: 3`, Firefox 128+ compatible).

---

### Task 1: Monorepo Scaffold, Shared Zod Schemas & Normalizer (`packages/core`)

**Files:**
- Create: `package.json`
- Create: `pnpm-workspace.yaml`
- Create: `tsconfig.base.json`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `packages/core/package.json`
- Create: `packages/core/tsconfig.json`
- Create: `packages/core/vitest.config.ts`
- Create: `packages/core/src/schemas.ts`
- Create: `packages/core/src/normalizer.ts`
- Create: `packages/core/src/index.ts`
- Test: `packages/core/src/__tests__/normalizer.test.ts`

**Interfaces:**
- Consumes: none (foundation package)
- Produces:
  - `RoleCategorySchema`, `ApplicationSourceSchema`, `ApplicationStatusSchema`, `EventTypeSchema`, `IngestChannelSchema`, `IngestStatusSchema`, `JdSummarySchema`, `ExtractedApplicationSchema`, `CapturePayloadSchema`, `AgentRequestSchema`, `BranchDimensionSchema`
  - `normalizeCompanyName(name: string): string`
  - `normalizeRoleTitle(title: string): string`
  - `canonicalizeJobUrl(rawUrl: string): string`
  - `deriveAppliedMonth(date: Date | string, timeZone?: string): string`
  - `tokenJaccardSimilarity(a: string, b: string): number`

- [ ] **Step 1: Initialize root workspace files and `packages/core` config**

Create `package.json`:
```json
{
  "name": "job-tracker-monorepo",
  "private": true,
  "scripts": {
    "test": "pnpm -r test",
    "typecheck": "pnpm -r typecheck"
  },
  "devDependencies": {
    "typescript": "^5.7.2"
  }
}
```

Create `pnpm-workspace.yaml`:
```yaml
packages:
  - "packages/*"
  - "apps/*"
```

Create `tsconfig.base.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "isolatedModules": true
  }
}
```

Create `.gitignore`:
```text
node_modules
.next
.output
.wxt
dist
coverage
.env
.env.local
```

Create `.env.example`:
```text
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/job_tracker
ALLOWED_OWNER_EMAIL=you@gmail.com
AUTH_SECRET=replace-with-32-byte-random-hex
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
INGEST_API_KEY=replace-with-long-random-token
CRON_SECRET=replace-with-cron-secret
LLM_PROVIDER=gemini
LLM_API_KEY=your-gemini-or-openai-key
USER_TIMEZONE=Asia/Kolkata
```

Create `packages/core/package.json`:
```json
{
  "name": "@job-tracker/core",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "./src/index.ts",
  "types": "./src/index.ts",
  "scripts": {
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "typescript": "^5.7.2",
    "vitest": "^2.1.8"
  }
}
```

Create `packages/core/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts"]
}
```

Create `packages/core/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
  },
});
```

- [ ] **Step 2: Write the failing normalizer test**

Create `packages/core/src/__tests__/normalizer.test.ts`:
```ts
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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm install; pnpm --filter @job-tracker/core test`
Expected: FAIL because `../normalizer` does not exist yet.

- [ ] **Step 4: Write `schemas.ts`, `normalizer.ts`, and `index.ts`**

Create `packages/core/src/schemas.ts`:
```ts
import { z } from 'zod';

export const RoleCategorySchema = z.enum([
  'frontend',
  'fullstack',
  'backend',
  'ai_ml',
  'mobile',
  'devops',
  'product',
  'design',
  'other',
]);
export type RoleCategory = z.infer<typeof RoleCategorySchema>;

export const ApplicationSourceSchema = z.enum([
  'linkedin',
  'wellfound',
  'email_outreach',
  'company_site',
  'referral',
  'other',
]);
export type ApplicationSource = z.infer<typeof ApplicationSourceSchema>;

export const ApplicationStatusSchema = z.enum([
  'applied',
  'screening',
  'assignment',
  'interview',
  'offer',
  'rejected',
  'ghosted',
  'withdrawn',
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const EventTypeSchema = z.enum([
  'applied',
  'cold_email_sent',
  'confirmation',
  'reply',
  'assessment',
  'interview',
  'offer',
  'rejection',
  'withdrawn',
  'note',
]);
export type EventType = z.infer<typeof EventTypeSchema>;

export const IngestChannelSchema = z.enum([
  'firefox_ext',
  'gmail_inbox',
  'gmail_sent',
  'agent_paste',
  'manual',
]);
export type IngestChannel = z.infer<typeof IngestChannelSchema>;

export const IngestStatusSchema = z.enum([
  'processed',
  'needs_review',
  'ignored',
  'failed',
]);
export type IngestStatus = z.infer<typeof IngestStatusSchema>;

export const JdSummarySchema = z.object({
  summary: z.string(),
  skills: z.array(z.string()).default([]),
  location: z.string().nullable().default(null),
  workMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']).default('unknown'),
  compensation: z.string().nullable().default(null),
});
export type JdSummary = z.infer<typeof JdSummarySchema>;

export const ExtractedApplicationSchema = z.object({
  isJobRelated: z.boolean(),
  intent: z.enum(['new_application', 'cold_outreach', 'status_update', 'noise']),
  companyName: z.string().min(1),
  companyDomain: z.string().nullable().default(null),
  roleTitle: z.string().min(1),
  roleCategory: RoleCategorySchema.default('other'),
  source: ApplicationSourceSchema.default('other'),
  statusUpdate: ApplicationStatusSchema.nullable().default(null),
  eventType: EventTypeSchema.default('applied'),
  summary: z.string().default(''),
  jdSummary: JdSummarySchema.nullable().default(null),
  confidence: z.number().min(0).max(1).default(0.9),
});
export type ExtractedApplication = z.infer<typeof ExtractedApplicationSchema>;

export const CapturePayloadSchema = z.object({
  url: z.string().url(),
  pageTitle: z.string().default(''),
  rawText: z.string().min(1).max(30000),
  hints: z
    .object({
      companyName: z.string().optional(),
      roleTitle: z.string().optional(),
      source: ApplicationSourceSchema.optional(),
      location: z.string().optional(),
    })
    .optional(),
});
export type CapturePayload = z.infer<typeof CapturePayloadSchema>;

export const AgentRequestSchema = z.object({
  input: z.string().min(1).max(30000),
  mode: z.enum(['auto', 'ingest', 'ask']).default('auto'),
});
export type AgentRequest = z.infer<typeof AgentRequestSchema>;

export const BranchDimensionSchema = z.enum([
  'appliedMonth',
  'roleCategory',
  'source',
  'company',
  'currentStatus',
]);
export type BranchDimension = z.infer<typeof BranchDimensionSchema>;

export interface ApplicationRecord {
  id: string;
  companyId: string;
  companyName: string;
  normalizedCompany: string;
  companyDomain: string | null;
  roleTitle: string;
  normalizedRole: string;
  roleCategory: RoleCategory;
  source: ApplicationSource;
  appliedAt: Date;
  appliedMonth: string;
  currentStatus: ApplicationStatus;
  jobUrl: string | null;
  gmailThreadId: string | null;
  needsReview: boolean;
}
```

Create `packages/core/src/normalizer.ts`:
```ts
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

export function deriveAppliedMonth(date: Date | string, timeZone = 'UTC'): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(d);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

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
```

Create `packages/core/src/index.ts`:
```ts
export * from './schemas';
export * from './normalizer';
```

- [ ] **Step 5: Run tests and typecheck, then commit**

Run: `pnpm --filter @job-tracker/core test; pnpm --filter @job-tracker/core typecheck`
Expected: PASS (5 tests passing, 0 type errors)

```bash
git add package.json pnpm-workspace.yaml tsconfig.base.json .gitignore .env.example packages/core
git commit -m "feat(core): scaffold monorepo, schemas, and normalizer"
```

---

### Task 2: Deduplication Engine & Non-Regressing Status Machine (`packages/core`)

**Files:**
- Create: `packages/core/src/deduplicator.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/__tests__/deduplicator.test.ts`

**Interfaces:**
- Consumes: `ApplicationRecord`, `ApplicationStatus`, `normalizeCompanyName`, `normalizeRoleTitle`, `canonicalizeJobUrl`, `tokenJaccardSimilarity`
- Produces:
  - `STATUS_RANK: Record<ApplicationStatus, number>`
  - `resolveNextStatus(current: ApplicationStatus, incoming: ApplicationStatus | null, isManual?: boolean): ApplicationStatus`
  - `DedupeCandidate`: `{ companyName: string; companyDomain?: string | null; roleTitle: string; jobUrl?: string | null; gmailThreadId?: string | null; occurredAt: Date }`
  - `DedupeMatchResult`: `{ match: ApplicationRecord | null; reason: 'gmail_thread' | 'job_url' | 'company_role_window' | 'generic_outreach_window' | 'none'; needsReview: boolean }`
  - `findMatchingApplication(candidate: DedupeCandidate, existing: ApplicationRecord[]): DedupeMatchResult`

- [ ] **Step 1: Write the failing deduplicator tests**

Create `packages/core/src/__tests__/deduplicator.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { findMatchingApplication, resolveNextStatus } from '../deduplicator';
import type { ApplicationRecord } from '../schemas';

const baseRecord: ApplicationRecord = {
  id: 'app-1',
  companyId: 'comp-1',
  companyName: 'Linear',
  normalizedCompany: 'linear',
  companyDomain: 'linear.app',
  roleTitle: 'Senior Frontend Engineer',
  normalizedRole: 'senior frontend engineer',
  roleCategory: 'frontend',
  source: 'linkedin',
  appliedAt: new Date('2026-12-01T10:00:00Z'),
  appliedMonth: '2026-12',
  currentStatus: 'applied',
  jobUrl: 'https://www.linkedin.com/jobs/view/12345/',
  gmailThreadId: null,
  needsReview: false,
};

describe('resolveNextStatus', () => {
  it('advances forward but never regresses on automated events', () => {
    expect(resolveNextStatus('applied', 'screening')).toBe('screening');
    expect(resolveNextStatus('interview', 'applied')).toBe('interview');
    expect(resolveNextStatus('offer', 'screening')).toBe('offer');
  });

  it('applies terminal statuses unless manually overridden', () => {
    expect(resolveNextStatus('interview', 'rejected')).toBe('rejected');
    expect(resolveNextStatus('rejected', 'applied')).toBe('rejected');
    expect(resolveNextStatus('rejected', 'interview', true)).toBe('interview');
  });
});

describe('findMatchingApplication', () => {
  it('matches by gmailThreadId first', () => {
    const existing = [{ ...baseRecord, gmailThreadId: 'thread-99' }];
    const res = findMatchingApplication(
      {
        companyName: 'Unknown',
        roleTitle: 'Update',
        gmailThreadId: 'thread-99',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
      },
      existing
    );
    expect(res.match?.id).toBe('app-1');
    expect(res.reason).toBe('gmail_thread');
    expect(res.needsReview).toBe(false);
  });

  it('matches LinkedIn confirmation email to Firefox extension capture within 30 days', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear Inc.',
        roleTitle: 'Senior Frontend Engineer (Remote)',
        occurredAt: new Date('2026-12-01T10:05:00Z'),
      },
      [baseRecord]
    );
    expect(res.match?.id).toBe('app-1');
    expect(res.reason).toBe('company_role_window');
  });

  it('does not merge different roles at the same company', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear',
        roleTitle: 'Staff Backend Systems Engineer',
        occurredAt: new Date('2026-12-02T10:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match).toBeNull();
    expect(res.reason).toBe('none');
  });

  it('does not merge same role outside the 30-day window', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear',
        roleTitle: 'Senior Frontend Engineer',
        occurredAt: new Date('2027-02-15T10:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match).toBeNull();
  });

  it('flags generic outreach overlap within 3 days as needsReview', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear',
        roleTitle: 'General Engineering',
        occurredAt: new Date('2026-12-02T12:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match?.id).toBe('app-1');
    expect(res.reason).toBe('generic_outreach_window');
    expect(res.needsReview).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/core test`
Expected: FAIL because `../deduplicator` does not exist yet.

- [ ] **Step 3: Implement `deduplicator.ts` and export it from `index.ts`**

Create `packages/core/src/deduplicator.ts`:
```ts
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

export interface DedupeCandidate {
  companyName: string;
  companyDomain?: string | null;
  roleTitle: string;
  jobUrl?: string | null;
  gmailThreadId?: string | null;
  occurredAt: Date;
}

export interface DedupeMatchResult {
  match: ApplicationRecord | null;
  reason: 'gmail_thread' | 'job_url' | 'company_role_window' | 'generic_outreach_window' | 'none';
  needsReview: boolean;
}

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

    if (diffDays <= 3 && (GENERIC_ROLES.has(normRole) || GENERIC_ROLES.has(app.normalizedRole))) {
      return { match: app, reason: 'generic_outreach_window', needsReview: true };
    }
  }

  return { match: null, reason: 'none', needsReview: false };
}
```

Update `packages/core/src/index.ts`:
```ts
export * from './schemas';
export * from './normalizer';
export * from './deduplicator';
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/core test; pnpm --filter @job-tracker/core typecheck`
Expected: PASS

```bash
git add packages/core/src/deduplicator.ts packages/core/src/index.ts packages/core/src/__tests__/deduplicator.test.ts
git commit -m "feat(core): add deduplication engine and non-regressing status machine"
```

---

### Task 3: Gmail Pre-Filter Rules & LLM Prompt Contracts (`packages/core`)

**Files:**
- Create: `packages/core/src/gmail-filter.ts`
- Create: `packages/core/src/prompts.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/__tests__/gmail-filter.test.ts`

**Interfaces:**
- Consumes: none
- Produces:
  - `EmailEnvelope`: `{ from: string; to: string[]; subject: string; snippet: string; hasResumeAttachment: boolean; isCalendarReply?: boolean }`
  - `shouldInspectInboxEmail(email: EmailEnvelope): boolean`
  - `shouldInspectSentEmail(email: EmailEnvelope): boolean`
  - `EMAIL_EXTRACTION_SYSTEM_PROMPT: string`
  - `JD_EXTRACTION_SYSTEM_PROMPT: string`
  - `buildEmailPromptInput(direction: 'inbox' | 'sent', subject: string, from: string, to: string, body: string): string`
  - `buildJdPromptInput(url: string | null, pageTitle: string | null, rawText: string): string`

- [ ] **Step 1: Write failing tests for Gmail Inbox & Sent pre-filters**

Create `packages/core/src/__tests__/gmail-filter.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { shouldInspectInboxEmail, shouldInspectSentEmail } from '../gmail-filter';

describe('gmail-filter', () => {
  it('accepts Inbox emails from known job/ATS domains', () => {
    expect(
      shouldInspectInboxEmail({
        from: 'jobs-noreply@linkedin.com',
        to: ['me@gmail.com'],
        subject: 'Gaurav, your application was sent to Vercel',
        snippet: 'Your application to Vercel',
        hasResumeAttachment: false,
      })
    ).toBe(true);
  });

  it('accepts Inbox emails containing recruiting/rejection keywords', () => {
    expect(
      shouldInspectInboxEmail({
        from: 'recruiting@stripe.com',
        to: ['me@gmail.com'],
        subject: 'Update on your Stripe application',
        snippet: 'Thank you for applying. Unfortunately we will not move forward...',
        hasResumeAttachment: false,
      })
    ).toBe(true);
  });

  it('ignores unrelated Inbox newsletters and receipts', () => {
    expect(
      shouldInspectInboxEmail({
        from: 'receipts@uber.com',
        to: ['me@gmail.com'],
        subject: 'Your Friday morning trip with Uber',
        snippet: 'Total ₹240',
        hasResumeAttachment: false,
      })
    ).toBe(false);
  });

  it('accepts Sent outreach emails with resume attachment or job outreach phrases', () => {
    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['cto@startup.io'],
        subject: 'Frontend Engineer role',
        snippet: 'Hi, I am interested in the Frontend role and attached my resume.',
        hasResumeAttachment: true,
      })
    ).toBe(true);
  });

  it('ignores Sent calendar replies and casual chats', () => {
    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['friend@gmail.com'],
        subject: 'Accepted: Dinner tonight',
        snippet: 'See you at 8pm',
        hasResumeAttachment: false,
        isCalendarReply: true,
      })
    ).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/core test`
Expected: FAIL because `../gmail-filter` does not exist.

- [ ] **Step 3: Implement `gmail-filter.ts` and `prompts.ts`**

Create `packages/core/src/gmail-filter.ts`:
```ts
export interface EmailEnvelope {
  from: string;
  to: string[];
  subject: string;
  snippet: string;
  hasResumeAttachment: boolean;
  isCalendarReply?: boolean;
}

const JOB_DOMAINS = [
  'linkedin.com',
  'wellfound.com',
  'angel.co',
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'myworkdayjobs.com',
  'smartrecruiters.com',
  'workable.com',
  'icims.com',
  'rippling.com',
  'breezy.hr',
];

const INBOX_KEYWORDS = [
  'thank you for applying',
  'thanks for applying',
  'application received',
  'your application was sent',
  'interview',
  'coding challenge',
  'take-home',
  'assessment',
  'unfortunately',
  'move forward',
  'next steps',
  'recruiter',
  'talent acquisition',
  'hiring team',
];

const SENT_KEYWORDS = [
  'applying for',
  'application for',
  'interested in',
  'resume',
  'curriculum vitae',
  'portfolio',
  'hiring',
  'open role',
  'engineer role',
];

export function shouldInspectInboxEmail(email: EmailEnvelope): boolean {
  const fromLower = email.from.toLowerCase();
  if (JOB_DOMAINS.some((domain) => fromLower.includes(domain))) {
    return true;
  }
  const haystack = `${email.subject}\n${email.snippet}`.toLowerCase();
  return INBOX_KEYWORDS.some((kw) => haystack.includes(kw));
}

export function shouldInspectSentEmail(email: EmailEnvelope): boolean {
  if (email.isCalendarReply) return false;
  if (/^(accepted|declined|tentative):/i.test(email.subject.trim())) return false;
  if (email.hasResumeAttachment) return true;
  const haystack = `${email.subject}\n${email.snippet}`.toLowerCase();
  return SENT_KEYWORDS.some((kw) => haystack.includes(kw));
}
```

Create `packages/core/src/prompts.ts`:
```ts
export const EMAIL_EXTRACTION_SYSTEM_PROMPT = `You extract structured job-application tracking data from emails.
Return ONLY valid JSON matching this schema:
{
  "isJobRelated": boolean,
  "intent": "new_application" | "cold_outreach" | "status_update" | "noise",
  "companyName": string,
  "companyDomain": string | null,
  "roleTitle": string,
  "roleCategory": "frontend" | "fullstack" | "backend" | "ai_ml" | "mobile" | "devops" | "product" | "design" | "other",
  "source": "linkedin" | "wellfound" | "email_outreach" | "company_site" | "referral" | "other",
  "statusUpdate": "applied" | "screening" | "assignment" | "interview" | "offer" | "rejected" | "ghosted" | "withdrawn" | null,
  "eventType": "applied" | "cold_email_sent" | "confirmation" | "reply" | "assessment" | "interview" | "offer" | "rejection" | "withdrawn" | "note",
  "summary": string,
  "jdSummary": null,
  "confidence": number
}
Rules:
- Mark marketing digests, job alerts ("30 new jobs for you"), and non-job emails as isJobRelated=false, intent="noise", companyName="Unknown", roleTitle="Unknown".
- For sent cold outreach emails, use intent="cold_outreach", source="email_outreach", eventType="cold_email_sent", statusUpdate="applied".
- Set confidence < 0.75 whenever company or role is ambiguous.`;

export const JD_EXTRACTION_SYSTEM_PROMPT = `You extract structured job-application tracking data from job descriptions, browser captures, or user notes.
Return ONLY valid JSON matching this schema:
{
  "isJobRelated": true,
  "intent": "new_application" | "cold_outreach" | "status_update" | "noise",
  "companyName": string,
  "companyDomain": string | null,
  "roleTitle": string,
  "roleCategory": "frontend" | "fullstack" | "backend" | "ai_ml" | "mobile" | "devops" | "product" | "design" | "other",
  "source": "linkedin" | "wellfound" | "email_outreach" | "company_site" | "referral" | "other",
  "statusUpdate": "applied" | "screening" | "assignment" | "interview" | "offer" | "rejected" | "ghosted" | "withdrawn" | null,
  "eventType": "applied" | "cold_email_sent" | "confirmation" | "reply" | "assessment" | "interview" | "offer" | "rejection" | "withdrawn" | "note",
  "summary": string,
  "jdSummary": {
    "summary": string,
    "skills": string[],
    "location": string | null,
    "workMode": "remote" | "hybrid" | "onsite" | "unknown",
    "compensation": string | null
  },
  "confidence": number
}
Rules:
- Infer source from URL (linkedin.com -> linkedin, wellfound.com -> wellfound, ATS/career domain -> company_site) unless user explicitly mentions cold email or referral.
- Keep jdSummary.skills concise (max 8 key technologies).`;

export function buildEmailPromptInput(
  direction: 'inbox' | 'sent',
  subject: string,
  from: string,
  to: string,
  body: string
): string {
  return [
    `Direction: ${direction}`,
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Body:\n${body.slice(0, 6000)}`,
  ].join('\n');
}

export function buildJdPromptInput(
  url: string | null,
  pageTitle: string | null,
  rawText: string
): string {
  return [
    `URL: ${url ?? 'none'}`,
    `Page Title: ${pageTitle ?? 'none'}`,
    `Content:\n${rawText.slice(0, 12000)}`,
  ].join('\n');
}
```

Update `packages/core/src/index.ts`:
```ts
export * from './schemas';
export * from './normalizer';
export * from './deduplicator';
export * from './gmail-filter';
export * from './prompts';
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/core test; pnpm --filter @job-tracker/core typecheck`
Expected: PASS

```bash
git add packages/core/src/gmail-filter.ts packages/core/src/prompts.ts packages/core/src/index.ts packages/core/src/__tests__/gmail-filter.test.ts
git commit -m "feat(core): add Gmail pre-filter rules and LLM prompt contracts"
```

---

### Task 4: Branch Tree, KPI, Monthly Series & Source ROI Aggregators (`packages/core`)

**Files:**
- Create: `packages/core/src/branch-tree.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/__tests__/branch-tree.test.ts`

**Interfaces:**
- Consumes: `ApplicationRecord`, `ApplicationSource`, `ApplicationStatus`, `BranchDimension`
- Produces:
  - `BranchTreeNode`: `{ id: string; label: string; dimension: BranchDimension | 'application'; totalApps: number; uniqueCompanies: number; responseCount: number; statusCounts: Partial<Record<ApplicationStatus, number>>; children: BranchTreeNode[]; application?: ApplicationRecord }`
  - `buildBranchTree(apps: ApplicationRecord[], dimensions: BranchDimension[]): BranchTreeNode[]`
  - `computeKpiSummary(apps: ApplicationRecord[], currentMonth: string, monthlyTarget: number): { uniqueCompanies: number; totalApplications: number; currentMonthApps: number; currentMonthCompanies: number; monthlyTarget: number; responseRate: number; activePipeline: number }`
  - `computeMonthlySeries(apps: ApplicationRecord[]): Array<{ month: string; totalApps: number; uniqueCompanies: number; byRoleCategory: Record<string, number>; bySource: Record<string, number>; byStatus: Record<string, number> }>`
  - `computeSourceRoi(apps: ApplicationRecord[]): Array<{ source: ApplicationSource; totalApps: number; uniqueCompanies: number; responseCount: number; responseRate: number; interviewCount: number; offerCount: number }>`

- [ ] **Step 1: Write failing tests for branch tree and analytics aggregators**

Create `packages/core/src/__tests__/branch-tree.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import {
  buildBranchTree,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
} from '../branch-tree';
import type { ApplicationRecord } from '../schemas';

const sampleApps: ApplicationRecord[] = [
  {
    id: '1',
    companyId: 'c-vercel',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Frontend Engineer',
    normalizedRole: 'frontend engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    appliedAt: new Date('2026-12-01T10:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'interview',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
  {
    id: '2',
    companyId: 'c-vercel',
    companyName: 'Vercel',
    normalizedCompany: 'vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'AI Engineer',
    normalizedRole: 'ai engineer',
    roleCategory: 'ai_ml',
    source: 'email_outreach',
    appliedAt: new Date('2026-12-02T10:00:00Z'),
    appliedMonth: '2026-12',
    currentStatus: 'applied',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
  {
    id: '3',
    companyId: 'c-linear',
    companyName: 'Linear',
    normalizedCompany: 'linear',
    companyDomain: 'linear.app',
    roleTitle: 'Product Engineer',
    normalizedRole: 'product engineer',
    roleCategory: 'fullstack',
    source: 'wellfound',
    appliedAt: new Date('2026-11-15T10:00:00Z'),
    appliedMonth: '2026-11',
    currentStatus: 'offer',
    jobUrl: null,
    gmailThreadId: null,
    needsReview: false,
  },
];

describe('branch-tree aggregators', () => {
  it('builds hierarchical branch tree with accurate uniqueCompanies counts', () => {
    const tree = buildBranchTree(sampleApps, ['appliedMonth', 'roleCategory', 'company']);
    expect(tree).toHaveLength(2);
    const dec = tree.find((n) => n.label === '2026-12')!;
    expect(dec.totalApps).toBe(2);
    expect(dec.uniqueCompanies).toBe(1); // both roles are at Vercel
    expect(dec.responseCount).toBe(1);
    expect(dec.children).toHaveLength(2);
  });

  it('computes KPI summary', () => {
    const kpis = computeKpiSummary(sampleApps, '2026-12', 30);
    expect(kpis.uniqueCompanies).toBe(2);
    expect(kpis.totalApplications).toBe(3);
    expect(kpis.currentMonthApps).toBe(2);
    expect(kpis.currentMonthCompanies).toBe(1);
    expect(kpis.responseRate).toBeCloseTo(2 / 3);
    expect(kpis.activePipeline).toBe(3);
  });

  it('computes monthly series and source ROI', () => {
    const monthly = computeMonthlySeries(sampleApps);
    expect(monthly.map((m) => m.month)).toEqual(['2026-11', '2026-12']);
    expect(monthly[1].uniqueCompanies).toBe(1);

    const roi = computeSourceRoi(sampleApps);
    const wf = roi.find((r) => r.source === 'wellfound')!;
    expect(wf.offerCount).toBe(1);
    expect(wf.responseRate).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/core test`
Expected: FAIL because `../branch-tree` does not exist.

- [ ] **Step 3: Implement `branch-tree.ts` and export it**

Create `packages/core/src/branch-tree.ts`:
```ts
import type {
  ApplicationRecord,
  ApplicationSource,
  ApplicationStatus,
  BranchDimension,
} from './schemas';

export interface BranchTreeNode {
  id: string;
  label: string;
  dimension: BranchDimension | 'application';
  totalApps: number;
  uniqueCompanies: number;
  responseCount: number;
  statusCounts: Partial<Record<ApplicationStatus, number>>;
  children: BranchTreeNode[];
  application?: ApplicationRecord;
}

const RESPONSE_STATUSES = new Set<ApplicationStatus>([
  'screening',
  'assignment',
  'interview',
  'offer',
]);

const TERMINAL_INACTIVE = new Set<ApplicationStatus>(['rejected', 'ghosted', 'withdrawn']);

function getDimensionValue(app: ApplicationRecord, dim: BranchDimension): string {
  switch (dim) {
    case 'appliedMonth':
      return app.appliedMonth;
    case 'roleCategory':
      return app.roleCategory;
    case 'source':
      return app.source;
    case 'company':
      return app.companyName;
    case 'currentStatus':
      return app.currentStatus;
  }
}

function summarizeApps(apps: ApplicationRecord[]) {
  const companies = new Set<string>();
  const statusCounts: Partial<Record<ApplicationStatus, number>> = {};
  let responseCount = 0;

  for (const app of apps) {
    companies.add(app.companyId);
    statusCounts[app.currentStatus] = (statusCounts[app.currentStatus] ?? 0) + 1;
    if (RESPONSE_STATUSES.has(app.currentStatus)) responseCount += 1;
  }

  return {
    totalApps: apps.length,
    uniqueCompanies: companies.size,
    responseCount,
    statusCounts,
  };
}

export function buildBranchTree(
  apps: ApplicationRecord[],
  dimensions: BranchDimension[],
  parentId = 'root'
): BranchTreeNode[] {
  if (dimensions.length === 0) {
    return [...apps]
      .sort((a, b) => b.appliedAt.getTime() - a.appliedAt.getTime())
      .map((app) => ({
        id: `${parentId}::app:${app.id}`,
        label: `${app.companyName} — ${app.roleTitle}`,
        dimension: 'application',
        totalApps: 1,
        uniqueCompanies: 1,
        responseCount: RESPONSE_STATUSES.has(app.currentStatus) ? 1 : 0,
        statusCounts: { [app.currentStatus]: 1 },
        children: [],
        application: app,
      }));
  }

  const [head, ...rest] = dimensions;
  const groups = new Map<string, ApplicationRecord[]>();
  for (const app of apps) {
    const key = getDimensionValue(app, head);
    const list = groups.get(key) ?? [];
    list.push(app);
    groups.set(key, list);
  }

  const sortedEntries = Array.from(groups.entries()).sort(([a], [b]) =>
    head === 'appliedMonth' ? b.localeCompare(a) : a.localeCompare(b)
  );

  return sortedEntries.map(([label, groupApps]) => {
    const id = `${parentId}::${head}:${label}`;
    const stats = summarizeApps(groupApps);
    return {
      id,
      label,
      dimension: head,
      ...stats,
      children: buildBranchTree(groupApps, rest, id),
    };
  });
}

export function computeKpiSummary(
  apps: ApplicationRecord[],
  currentMonth: string,
  monthlyTarget: number
) {
  const allCompanies = new Set(apps.map((a) => a.companyId));
  const monthApps = apps.filter((a) => a.appliedMonth === currentMonth);
  const monthCompanies = new Set(monthApps.map((a) => a.companyId));
  const responses = apps.filter((a) => RESPONSE_STATUSES.has(a.currentStatus)).length;
  const activePipeline = apps.filter((a) => !TERMINAL_INACTIVE.has(a.currentStatus)).length;

  return {
    uniqueCompanies: allCompanies.size,
    totalApplications: apps.length,
    currentMonthApps: monthApps.length,
    currentMonthCompanies: monthCompanies.size,
    monthlyTarget,
    responseRate: apps.length === 0 ? 0 : responses / apps.length,
    activePipeline,
  };
}

export function computeMonthlySeries(apps: ApplicationRecord[]) {
  const byMonth = new Map<string, ApplicationRecord[]>();
  for (const app of apps) {
    const list = byMonth.get(app.appliedMonth) ?? [];
    list.push(app);
    byMonth.set(app.appliedMonth, list);
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, items]) => {
      const companies = new Set(items.map((i) => i.companyId));
      const byRoleCategory: Record<string, number> = {};
      const bySource: Record<string, number> = {};
      const byStatus: Record<string, number> = {};

      for (const item of items) {
        byRoleCategory[item.roleCategory] = (byRoleCategory[item.roleCategory] ?? 0) + 1;
        bySource[item.source] = (bySource[item.source] ?? 0) + 1;
        byStatus[item.currentStatus] = (byStatus[item.currentStatus] ?? 0) + 1;
      }

      return {
        month,
        totalApps: items.length,
        uniqueCompanies: companies.size,
        byRoleCategory,
        bySource,
        byStatus,
      };
    });
}

export function computeSourceRoi(apps: ApplicationRecord[]) {
  const bySource = new Map<ApplicationSource, ApplicationRecord[]>();
  for (const app of apps) {
    const list = bySource.get(app.source) ?? [];
    list.push(app);
    bySource.set(app.source, list);
  }

  return Array.from(bySource.entries())
    .map(([source, items]) => {
      const companies = new Set(items.map((i) => i.companyId));
      const responseCount = items.filter((i) => RESPONSE_STATUSES.has(i.currentStatus)).length;
      const interviewCount = items.filter(
        (i) => i.currentStatus === 'interview' || i.currentStatus === 'offer'
      ).length;
      const offerCount = items.filter((i) => i.currentStatus === 'offer').length;

      return {
        source,
        totalApps: items.length,
        uniqueCompanies: companies.size,
        responseCount,
        responseRate: items.length === 0 ? 0 : responseCount / items.length,
        interviewCount,
        offerCount,
      };
    })
    .sort((a, b) => b.totalApps - a.totalApps);
}
```

Update `packages/core/src/index.ts`:
```ts
export * from './schemas';
export * from './normalizer';
export * from './deduplicator';
export * from './gmail-filter';
export * from './prompts';
export * from './branch-tree';
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/core test; pnpm --filter @job-tracker/core typecheck`
Expected: PASS

```bash
git add packages/core/src/branch-tree.ts packages/core/src/index.ts packages/core/src/__tests__/branch-tree.test.ts
git commit -m "feat(core): add branch tree, KPI, monthly, and source ROI aggregators"
```

---

### Task 5: Web App Scaffold, Postgres Drizzle Schema & Crypto/SSRF Utilities (`apps/web`)

**Files:**
- Create: `apps/web/package.json`
- Create: `apps/web/tsconfig.json`
- Create: `apps/web/next.config.ts`
- Create: `apps/web/drizzle.config.ts`
- Create: `apps/web/vitest.config.ts`
- Create: `apps/web/src/db/schema.ts`
- Create: `apps/web/src/db/index.ts`
- Create: `apps/web/src/lib/crypto.ts`
- Create: `apps/web/src/lib/ssrf.ts`
- Test: `apps/web/src/__tests__/security.test.ts`

**Interfaces:**
- Consumes: `@job-tracker/core` schemas (`JdSummary`)
- Produces:
  - Drizzle tables: `ownerSettings`, `companies`, `applications`, `applicationEvents`, `ingestionLogs`
  - `encryptSecret(plaintext: string, keyHex: string): string`
  - `decryptSecret(payload: string, keyHex: string): string`
  - `verifyBearerToken(authHeader: string | null, expectedSecret: string | undefined): boolean`
  - `assertSafePublicUrl(rawUrl: string): URL`
  - `fetchReadablePageText(rawUrl: string): Promise<{ ok: true; text: string; title: string } | { ok: false; blocked: boolean; reason: string }>`

- [ ] **Step 1: Scaffold `apps/web` config files**

Create `apps/web/package.json`:
```json
{
  "name": "@job-tracker/web",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build": "next build",
    "start": "next start",
    "test": "vitest run",
    "typecheck": "tsc --noEmit",
    "db:push": "drizzle-kit push"
  },
  "dependencies": {
    "@dagrejs/dagre": "^1.1.4",
    "@job-tracker/core": "workspace:*",
    "@xyflow/react": "^12.4.2",
    "cheerio": "^1.0.0",
    "drizzle-orm": "^0.38.3",
    "lucide-react": "^0.468.0",
    "next": "^15.1.3",
    "next-auth": "^5.0.0-beta.25",
    "pg": "^8.13.1",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "recharts": "^2.15.0",
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "@tailwindcss/postcss": "^4.0.0",
    "@types/node": "^22.10.2",
    "@types/pg": "^8.11.10",
    "@types/react": "^19.0.2",
    "@types/react-dom": "^19.0.2",
    "drizzle-kit": "^0.30.1",
    "tailwindcss": "^4.0.0",
    "typescript": "^5.7.2",
    "vitest": "^2.1.8"
  }
}
```

Create `apps/web/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "lib": ["dom", "dom.iterable", "esnext"],
    "allowJs": true,
    "noEmit": true,
    "jsx": "preserve",
    "plugins": [{ "name": "next" }],
    "paths": {
      "@/*": ["./src/*"]
    }
  },
  "include": ["next-env.d.ts", "src/**/*.ts", "src/**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

Create `apps/web/next.config.ts`:
```ts
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@job-tracker/core'],
};

export default nextConfig;
```

Create `apps/web/drizzle.config.ts`:
```ts
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? '',
  },
});
```

Create `apps/web/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
  },
});
```

- [ ] **Step 2: Write failing tests for crypto and SSRF protection**

Create `apps/web/src/__tests__/security.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, verifyBearerToken } from '../lib/crypto';
import { assertSafePublicUrl } from '../lib/ssrf';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('crypto utilities', () => {
  it('encrypts and decrypts secrets symmetrically with AES-256-GCM', () => {
    const token = '1//0gRefreshTokenExample_XYZ';
    const encrypted = encryptSecret(token, TEST_KEY);
    expect(encrypted).not.toContain(token);
    expect(decryptSecret(encrypted, TEST_KEY)).toBe(token);
  });

  it('verifies bearer tokens via constant-time hash comparison', () => {
    expect(verifyBearerToken('Bearer super-secret', 'super-secret')).toBe(true);
    expect(verifyBearerToken('Bearer wrong-secret', 'super-secret')).toBe(false);
    expect(verifyBearerToken(null, 'super-secret')).toBe(false);
  });
});

describe('SSRF guard', () => {
  it('allows public HTTPS career URLs', () => {
    const url = assertSafePublicUrl('https://jobs.lever.co/linear/123');
    expect(url.hostname).toBe('jobs.lever.co');
  });

  it('blocks loopback, private IPv4, metadata IPs, and non-HTTP schemes', () => {
    expect(() => assertSafePublicUrl('http://127.0.0.1:8080/admin')).toThrow();
    expect(() => assertSafePublicUrl('http://localhost:3000')).toThrow();
    expect(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/')).toThrow();
    expect(() => assertSafePublicUrl('http://10.0.0.5/internal')).toThrow();
    expect(() => assertSafePublicUrl('file:///etc/passwd')).toThrow();
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm install; pnpm --filter @job-tracker/web test`
Expected: FAIL because `../lib/crypto` and `../lib/ssrf` do not exist.

- [ ] **Step 4: Implement Drizzle schema, DB connector, `crypto.ts`, and `ssrf.ts`**

Create `apps/web/src/db/schema.ts`:
```ts
import type { JdSummary } from '@job-tracker/core';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

export const roleCategoryEnum = pgEnum('role_category', [
  'frontend',
  'fullstack',
  'backend',
  'ai_ml',
  'mobile',
  'devops',
  'product',
  'design',
  'other',
]);

export const applicationSourceEnum = pgEnum('application_source', [
  'linkedin',
  'wellfound',
  'email_outreach',
  'company_site',
  'referral',
  'other',
]);

export const applicationStatusEnum = pgEnum('application_status', [
  'applied',
  'screening',
  'assignment',
  'interview',
  'offer',
  'rejected',
  'ghosted',
  'withdrawn',
]);

export const eventTypeEnum = pgEnum('event_type', [
  'applied',
  'cold_email_sent',
  'confirmation',
  'reply',
  'assessment',
  'interview',
  'offer',
  'rejection',
  'withdrawn',
  'note',
]);

export const ingestChannelEnum = pgEnum('ingest_channel', [
  'firefox_ext',
  'gmail_inbox',
  'gmail_sent',
  'agent_paste',
  'manual',
]);

export const ingestStatusEnum = pgEnum('ingest_status', [
  'processed',
  'needs_review',
  'ignored',
  'failed',
]);

export const ownerSettings = pgTable('owner_settings', {
  id: serial('id').primaryKey(),
  ownerEmail: text('owner_email').notNull(),
  encryptedGmailRefreshToken: text('encrypted_gmail_refresh_token'),
  gmailHistoryId: text('gmail_history_id'),
  gmailTokenInvalid: boolean('gmail_token_invalid').default(false).notNull(),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  monthlyTargetApps: integer('monthly_target_apps').default(30).notNull(),
});

export const companies = pgTable(
  'companies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    domain: text('domain'),
    websiteUrl: text('website_url'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('companies_normalized_name_idx').on(table.normalizedName)]
);

export const applications = pgTable(
  'applications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id, { onDelete: 'cascade' }),
    roleTitle: text('role_title').notNull(),
    normalizedRole: text('normalized_role').notNull(),
    roleCategory: roleCategoryEnum('role_category').default('other').notNull(),
    source: applicationSourceEnum('source').default('other').notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).defaultNow().notNull(),
    appliedMonth: varchar('applied_month', { length: 7 }).notNull(),
    currentStatus: applicationStatusEnum('current_status').default('applied').notNull(),
    jobUrl: text('job_url'),
    jdRaw: text('jd_raw'),
    jdSummary: jsonb('jd_summary').$type<JdSummary | null>(),
    gmailThreadId: text('gmail_thread_id'),
    needsReview: boolean('needs_review').default(false).notNull(),
    confidence: real('confidence').default(1.0).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('applications_company_idx').on(table.companyId),
    index('applications_month_idx').on(table.appliedMonth),
    index('applications_gmail_thread_idx').on(table.gmailThreadId),
  ]
);

export const applicationEvents = pgTable(
  'application_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    applicationId: uuid('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    eventType: eventTypeEnum('event_type').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).defaultNow().notNull(),
    channel: ingestChannelEnum('channel').notNull(),
    externalRef: text('external_ref'),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('application_events_app_idx').on(table.applicationId)]
);

export const ingestionLogs = pgTable(
  'ingestion_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    channel: ingestChannelEnum('channel').notNull(),
    externalId: text('external_id').notNull(),
    status: ingestStatusEnum('status').notNull(),
    errorMessage: text('error_message'),
    applicationId: uuid('application_id').references(() => applications.id, {
      onDelete: 'set null',
    }),
    rawPayload: jsonb('raw_payload').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('ingestion_logs_channel_ext_idx').on(table.channel, table.externalId)]
);
```

Create `apps/web/src/db/index.ts`:
```ts
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const globalForDb = globalThis as unknown as { pool?: Pool };

const pool =
  globalForDb.pool ??
  new Pool({
    connectionString: process.env.DATABASE_URL,
  });

if (process.env.NODE_ENV !== 'production') {
  globalForDb.pool = pool;
}

export const db = drizzle(pool, { schema });
export type Database = typeof db;
```

Create `apps/web/src/lib/crypto.ts`:
```ts
import crypto from 'node:crypto';

export function encryptSecret(plaintext: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('ENCRYPTION_KEY must be a 64-character hex string (32 bytes)');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload: string, keyHex: string): string {
  const [ivHex, tagHex, dataHex] = payload.split(':');
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error('Malformed encrypted payload');
  }
  const key = Buffer.from(keyHex, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function verifyBearerToken(
  authHeader: string | null,
  expectedSecret: string | undefined
): boolean {
  if (!authHeader || !expectedSecret) return false;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;

  const providedHash = crypto.createHash('sha256').update(match[1].trim()).digest();
  const expectedHash = crypto.createHash('sha256').update(expectedSecret.trim()).digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}
```

Create `apps/web/src/lib/ssrf.ts`:
```ts
import * as cheerio from 'cheerio';

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fe80:/i,
  /^\[?fc00:/i,
  /^\[?fd00:/i,
  /\.local$/i,
  /\.internal$/i,
];

export function assertSafePublicUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted');
  }
  const host = url.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error(`Blocked non-public host: ${host}`);
  }
  return url;
}

export async function fetchReadablePageText(
  rawUrl: string
): Promise<{ ok: true; text: string; title: string } | { ok: false; blocked: boolean; reason: string }> {
  let target: URL;
  try {
    target = assertSafePublicUrl(rawUrl);
  } catch (err) {
    return {
      ok: false,
      blocked: true,
      reason: err instanceof Error ? err.message : 'Invalid URL',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(target.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PersonalJobTracker/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      return {
        ok: false,
        blocked: true,
        reason: `Site returned HTTP ${res.status} (login wall or bot protection)`,
      };
    }
    if (!res.ok) {
      return { ok: false, blocked: false, reason: `HTTP ${res.status}` };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    $('script, style, nav, footer, noscript').remove();
    const title = $('title').text().trim();
    const text = ($('main').text() || $('article').text() || $('body').text())
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 12_000);

    if (text.length < 100 || /sign in to view|captcha|enable javascript/i.test(text.slice(0, 500))) {
      return {
        ok: false,
        blocked: true,
        reason: 'Page appears to require login or JavaScript rendering',
      };
    }

    return { ok: true, text, title };
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      reason: err instanceof Error ? err.message : 'Fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}
```

- [ ] **Step 5: Run tests and commit**

Run: `pnpm --filter @job-tracker/web test; pnpm --filter @job-tracker/web typecheck`
Expected: PASS

```bash
git add apps/web/package.json apps/web/tsconfig.json apps/web/next.config.ts apps/web/drizzle.config.ts apps/web/vitest.config.ts apps/web/src/db apps/web/src/lib/crypto.ts apps/web/src/lib/ssrf.ts apps/web/src/__tests__/security.test.ts
git commit -m "feat(web): add Drizzle schema, crypto, and SSRF protection"
```

---

### Task 6: Single-Owner Google OAuth & Encrypted Gmail Token Storage (`apps/web`)

**Files:**
- Create: `apps/web/src/lib/auth.ts`
- Create: `apps/web/src/app/api/auth/[...nextauth]/route.ts`
- Test: `apps/web/src/__tests__/auth-guard.test.ts`

**Interfaces:**
- Consumes: `db`, `ownerSettings`, `encryptSecret`
- Produces:
  - `isAllowedOwnerEmail(email: string | null | undefined, allowedEmail: string | undefined): boolean`
  - `handlers`, `auth`, `signIn`, `signOut` from `src/lib/auth.ts`
  - `requireOwnerSession(): Promise<{ email: string } | null>`

- [ ] **Step 1: Write failing test for single-owner email guard**

Create `apps/web/src/__tests__/auth-guard.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { isAllowedOwnerEmail } from '../lib/auth-guard';

describe('isAllowedOwnerEmail', () => {
  it('allows only exact case-insensitive match with ALLOWED_OWNER_EMAIL', () => {
    expect(isAllowedOwnerEmail('Gaurav@gmail.com', 'gaurav@gmail.com')).toBe(true);
    expect(isAllowedOwnerEmail('stranger@gmail.com', 'gaurav@gmail.com')).toBe(false);
    expect(isAllowedOwnerEmail(null, 'gaurav@gmail.com')).toBe(false);
    expect(isAllowedOwnerEmail('gaurav@gmail.com', undefined)).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/web test`
Expected: FAIL because `../lib/auth-guard` does not exist.

- [ ] **Step 3: Implement `auth-guard.ts`, `auth.ts`, and NextAuth route**

Create `apps/web/src/lib/auth-guard.ts`:
```ts
export function isAllowedOwnerEmail(
  email: string | null | undefined,
  allowedEmail: string | undefined
): boolean {
  if (!email || !allowedEmail) return false;
  return email.trim().toLowerCase() === allowedEmail.trim().toLowerCase();
}
```

Create `apps/web/src/lib/auth.ts`:
```ts
import NextAuth from 'next-auth';
import Google from 'next-auth/providers/google';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { isAllowedOwnerEmail } from './auth-guard';
import { encryptSecret } from './crypto';

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID ?? '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      authorization: {
        params: {
          scope: 'openid email profile https://www.googleapis.com/auth/gmail.readonly',
          access_type: 'offline',
          prompt: 'consent',
        },
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account }) {
      if (!isAllowedOwnerEmail(user.email, process.env.ALLOWED_OWNER_EMAIL)) {
        return false;
      }

      if (account?.refresh_token && process.env.ENCRYPTION_KEY && user.email) {
        const encrypted = encryptSecret(account.refresh_token, process.env.ENCRYPTION_KEY);
        const existing = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
        if (existing.length === 0) {
          await db.insert(ownerSettings).values({
            id: 1,
            ownerEmail: user.email,
            encryptedGmailRefreshToken: encrypted,
            gmailTokenInvalid: false,
          });
        } else {
          await db
            .update(ownerSettings)
            .set({
              ownerEmail: user.email,
              encryptedGmailRefreshToken: encrypted,
              gmailTokenInvalid: false,
            })
            .where(eq(ownerSettings.id, 1));
        }
      }

      return true;
    },
  },
});

export async function requireOwnerSession(): Promise<{ email: string } | null> {
  const session = await auth();
  const email = session?.user?.email;
  if (!isAllowedOwnerEmail(email, process.env.ALLOWED_OWNER_EMAIL)) {
    return null;
  }
  return { email: email! };
}
```

Create `apps/web/src/app/api/auth/[...nextauth]/route.ts`:
```ts
import { handlers } from '@/lib/auth';

export const { GET, POST } = handlers;
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/web test; pnpm --filter @job-tracker/web typecheck`
Expected: PASS

```bash
git add apps/web/src/lib/auth-guard.ts apps/web/src/lib/auth.ts apps/web/src/app/api/auth apps/web/src/__tests__/auth-guard.test.ts
git commit -m "feat(web): add single-owner Google OAuth and encrypted Gmail token storage"
```

---

### Task 7: LLM Client, Idempotent Ingest Service & Extension Capture Route (`apps/web`)

**Files:**
- Create: `apps/web/src/lib/llm.ts`
- Create: `apps/web/src/lib/ingest-service.ts`
- Create: `apps/web/src/app/api/ingest/capture/route.ts`
- Test: `apps/web/src/__tests__/ingest-service.test.ts`

**Interfaces:**
- Consumes: `@job-tracker/core` (`ExtractedApplicationSchema`, `CapturePayloadSchema`, `normalizeCompanyName`, `normalizeRoleTitle`, `canonicalizeJobUrl`, `deriveAppliedMonth`, `findMatchingApplication`, `resolveNextStatus`), `db`, `verifyBearerToken`
- Produces:
  - `extractStructuredJson<T>(systemPrompt: string, userPrompt: string, schema: z.ZodType<T>): Promise<T>`
  - `ingestCandidate(params: IngestCandidateInput, deps?: IngestDeps): Promise<IngestResult>`
  - `POST /api/ingest/capture`

- [ ] **Step 1: Write failing tests for idempotent ingestion & deduplication persistence**

Create `apps/web/src/__tests__/ingest-service.test.ts`:
```ts
import { describe, expect, it, vi } from 'vitest';
import type { ApplicationRecord, ExtractedApplication } from '@job-tracker/core';
import { processIngestCandidate, type IngestStore } from '../lib/ingest-service';

function makeMemoryStore(initialApps: ApplicationRecord[] = []): IngestStore {
  const logs = new Map<string, { status: string; applicationId: string | null }>();
  const companies = new Map<string, { id: string; name: string; normalizedName: string; domain: string | null }>();
  const apps = [...initialApps];
  const events: Array<{ applicationId: string; eventType: string; summary: string }> = [];

  for (const a of apps) {
    companies.set(a.normalizedCompany, {
      id: a.companyId,
      name: a.companyName,
      normalizedName: a.normalizedCompany,
      domain: a.companyDomain,
    });
  }

  return {
    async findIngestionLog(channel, externalId) {
      return logs.get(`${channel}:${externalId}`) ?? null;
    },
    async upsertIngestionLog(entry) {
      logs.set(`${entry.channel}:${entry.externalId}`, {
        status: entry.status,
        applicationId: entry.applicationId ?? null,
      });
    },
    async listRecentApplications() {
      return apps;
    },
    async upsertCompany({ name, normalizedName, domain }) {
      const existing = companies.get(normalizedName);
      if (existing) return existing;
      const created = { id: `comp-${companies.size + 1}`, name, normalizedName, domain: domain ?? null };
      companies.set(normalizedName, created);
      return created;
    },
    async createApplication(data) {
      const created: ApplicationRecord = {
        id: `app-${apps.length + 1}`,
        companyId: data.companyId,
        companyName: data.companyName,
        normalizedCompany: data.normalizedCompany,
        companyDomain: data.companyDomain,
        roleTitle: data.roleTitle,
        normalizedRole: data.normalizedRole,
        roleCategory: data.roleCategory,
        source: data.source,
        appliedAt: data.appliedAt,
        appliedMonth: data.appliedMonth,
        currentStatus: data.currentStatus,
        jobUrl: data.jobUrl,
        gmailThreadId: data.gmailThreadId,
        needsReview: data.needsReview,
      };
      apps.push(created);
      return created;
    },
    async updateApplication(id, patch) {
      const idx = apps.findIndex((a) => a.id === id);
      apps[idx] = { ...apps[idx], ...patch };
      return apps[idx];
    },
    async addEvent(event) {
      events.push({
        applicationId: event.applicationId,
        eventType: event.eventType,
        summary: event.summary,
      });
    },
    _events: events,
    _apps: apps,
  } as IngestStore & { _events: typeof events; _apps: typeof apps };
}

describe('processIngestCandidate', () => {
  const extracted: ExtractedApplication = {
    isJobRelated: true,
    intent: 'new_application',
    companyName: 'Vercel',
    companyDomain: 'vercel.com',
    roleTitle: 'Senior Frontend Engineer',
    roleCategory: 'frontend',
    source: 'linkedin',
    statusUpdate: 'applied',
    eventType: 'applied',
    summary: 'Applied via LinkedIn',
    jdSummary: null,
    confidence: 0.95,
  };

  it('creates a new application and enforces idempotency on repeat externalId', async () => {
    const store = makeMemoryStore();
    const first = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(first.action).toBe('created');

    const second = await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'https://www.linkedin.com/jobs/view/999/',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );
    expect(second.action).toBe('duplicate_ignored');
  });

  it('deduplicates a Gmail confirmation against an existing Firefox capture and advances status on interview', async () => {
    const store = makeMemoryStore();
    await processIngestCandidate(
      {
        channel: 'firefox_ext',
        externalId: 'url-1',
        extracted,
        jobUrl: 'https://www.linkedin.com/jobs/view/999/',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
        rawPayload: {},
      },
      store
    );

    const updated = await processIngestCandidate(
      {
        channel: 'gmail_inbox',
        externalId: 'msg-555',
        extracted: {
          ...extracted,
          intent: 'status_update',
          companyName: 'Vercel Inc.',
          statusUpdate: 'interview',
          eventType: 'interview',
          summary: 'Phone screen invite',
        },
        gmailThreadId: 'thr-555',
        occurredAt: new Date('2026-12-04T12:00:00Z'),
        rawPayload: {},
      },
      store
    );

    expect(updated.action).toBe('updated');
    expect(updated.application?.currentStatus).toBe('interview');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/web test`
Expected: FAIL because `../lib/ingest-service` does not exist.

- [ ] **Step 3: Implement `llm.ts`, `ingest-service.ts`, and `/api/ingest/capture/route.ts`**

Create `apps/web/src/lib/llm.ts`:
```ts
import type { z } from 'zod';

export async function extractStructuredJson<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T>
): Promise<T> {
  const provider = (process.env.LLM_PROVIDER ?? 'gemini').toLowerCase();
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    throw new Error('LLM_API_KEY is not configured');
  }

  let rawText: string;
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.LLM_MODEL ?? 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        temperature: 0,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI error: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    rawText = json.choices[0]?.message?.content ?? '{}';
  } else {
    const model = process.env.LLM_MODEL ?? 'gemini-2.5-flash';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`Gemini error: ${res.status} ${await res.text()}`);
    }
    const json = (await res.json()) as {
      candidates: Array<{ content: { parts: Array<{ text: string }> } }>;
    };
    rawText = json.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}';
  }

  const parsedJson = JSON.parse(rawText);
  return schema.parse(parsedJson);
}
```

Create `apps/web/src/lib/ingest-service.ts`:
```ts
import {
  canonicalizeJobUrl,
  deriveAppliedMonth,
  findMatchingApplication,
  normalizeCompanyName,
  normalizeRoleTitle,
  resolveNextStatus,
  type ApplicationRecord,
  type ApplicationStatus,
  type ExtractedApplication,
  type IngestChannel,
  type IngestStatus,
} from '@job-tracker/core';
import { desc, eq, and } from 'drizzle-orm';
import { db } from '@/db';
import { applicationEvents, applications, companies, ingestionLogs } from '@/db/schema';

export interface IngestCandidateInput {
  channel: IngestChannel;
  externalId: string;
  extracted: ExtractedApplication;
  jobUrl?: string | null;
  jdRaw?: string | null;
  gmailThreadId?: string | null;
  occurredAt: Date;
  rawPayload: Record<string, unknown>;
}

export interface IngestStore {
  findIngestionLog(
    channel: IngestChannel,
    externalId: string
  ): Promise<{ status: string; applicationId: string | null } | null>;
  upsertIngestionLog(entry: {
    channel: IngestChannel;
    externalId: string;
    status: IngestStatus;
    errorMessage?: string | null;
    applicationId?: string | null;
    rawPayload: Record<string, unknown>;
  }): Promise<void>;
  listRecentApplications(): Promise<ApplicationRecord[]>;
  upsertCompany(input: {
    name: string;
    normalizedName: string;
    domain: string | null;
  }): Promise<{ id: string; name: string; normalizedName: string; domain: string | null }>;
  createApplication(input: {
    companyId: string;
    companyName: string;
    normalizedCompany: string;
    companyDomain: string | null;
    roleTitle: string;
    normalizedRole: string;
    roleCategory: ApplicationRecord['roleCategory'];
    source: ApplicationRecord['source'];
    appliedAt: Date;
    appliedMonth: string;
    currentStatus: ApplicationStatus;
    jobUrl: string | null;
    jdRaw: string | null;
    jdSummary: ExtractedApplication['jdSummary'];
    gmailThreadId: string | null;
    needsReview: boolean;
    confidence: number;
  }): Promise<ApplicationRecord>;
  updateApplication(
    id: string,
    patch: Partial<{
      currentStatus: ApplicationStatus;
      jobUrl: string | null;
      jdRaw: string | null;
      jdSummary: ExtractedApplication['jdSummary'];
      gmailThreadId: string | null;
      needsReview: boolean;
    }>
  ): Promise<ApplicationRecord>;
  addEvent(input: {
    applicationId: string;
    eventType: ExtractedApplication['eventType'];
    occurredAt: Date;
    channel: IngestChannel;
    externalRef: string;
    summary: string;
  }): Promise<void>;
}

export const drizzleIngestStore: IngestStore = {
  async findIngestionLog(channel, externalId) {
    const rows = await db
      .select({ status: ingestionLogs.status, applicationId: ingestionLogs.applicationId })
      .from(ingestionLogs)
      .where(and(eq(ingestionLogs.channel, channel), eq(ingestionLogs.externalId, externalId)));
    return rows[0] ?? null;
  },
  async upsertIngestionLog(entry) {
    await db
      .insert(ingestionLogs)
      .values({
        channel: entry.channel,
        externalId: entry.externalId,
        status: entry.status,
        errorMessage: entry.errorMessage ?? null,
        applicationId: entry.applicationId ?? null,
        rawPayload: entry.rawPayload,
      })
      .onConflictDoUpdate({
        target: [ingestionLogs.channel, ingestionLogs.externalId],
        set: {
          status: entry.status,
          errorMessage: entry.errorMessage ?? null,
          applicationId: entry.applicationId ?? null,
          rawPayload: entry.rawPayload,
        },
      });
  },
  async listRecentApplications() {
    const rows = await db
      .select({
        id: applications.id,
        companyId: applications.companyId,
        companyName: companies.name,
        normalizedCompany: companies.normalizedName,
        companyDomain: companies.domain,
        roleTitle: applications.roleTitle,
        normalizedRole: applications.normalizedRole,
        roleCategory: applications.roleCategory,
        source: applications.source,
        appliedAt: applications.appliedAt,
        appliedMonth: applications.appliedMonth,
        currentStatus: applications.currentStatus,
        jobUrl: applications.jobUrl,
        gmailThreadId: applications.gmailThreadId,
        needsReview: applications.needsReview,
      })
      .from(applications)
      .innerJoin(companies, eq(applications.companyId, companies.id))
      .orderBy(desc(applications.appliedAt));
    return rows;
  },
  async upsertCompany({ name, normalizedName, domain }) {
    const existing = await db
      .select()
      .from(companies)
      .where(eq(companies.normalizedName, normalizedName));
    if (existing[0]) return existing[0];
    const [inserted] = await db
      .insert(companies)
      .values({ name, normalizedName, domain })
      .returning();
    return inserted;
  },
  async createApplication(input) {
    const [inserted] = await db
      .insert(applications)
      .values({
        companyId: input.companyId,
        roleTitle: input.roleTitle,
        normalizedRole: input.normalizedRole,
        roleCategory: input.roleCategory,
        source: input.source,
        appliedAt: input.appliedAt,
        appliedMonth: input.appliedMonth,
        currentStatus: input.currentStatus,
        jobUrl: input.jobUrl,
        jdRaw: input.jdRaw,
        jdSummary: input.jdSummary,
        gmailThreadId: input.gmailThreadId,
        needsReview: input.needsReview,
        confidence: input.confidence,
      })
      .returning();

    return {
      id: inserted.id,
      companyId: inserted.companyId,
      companyName: input.companyName,
      normalizedCompany: input.normalizedCompany,
      companyDomain: input.companyDomain,
      roleTitle: inserted.roleTitle,
      normalizedRole: inserted.normalizedRole,
      roleCategory: inserted.roleCategory,
      source: inserted.source,
      appliedAt: inserted.appliedAt,
      appliedMonth: inserted.appliedMonth,
      currentStatus: inserted.currentStatus,
      jobUrl: inserted.jobUrl,
      gmailThreadId: inserted.gmailThreadId,
      needsReview: inserted.needsReview,
    };
  },
  async updateApplication(id, patch) {
    await db
      .update(applications)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(applications.id, id));
    const all = await drizzleIngestStore.listRecentApplications();
    return all.find((a) => a.id === id)!;
  },
  async addEvent(input) {
    await db.insert(applicationEvents).values({
      applicationId: input.applicationId,
      eventType: input.eventType,
      occurredAt: input.occurredAt,
      channel: input.channel,
      externalRef: input.externalRef,
      summary: input.summary,
    });
  },
};

export interface IngestResult {
  action: 'created' | 'updated' | 'ignored' | 'duplicate_ignored';
  application?: ApplicationRecord;
}

export async function processIngestCandidate(
  input: IngestCandidateInput,
  store: IngestStore = drizzleIngestStore
): Promise<IngestResult> {
  const existingLog = await store.findIngestionLog(input.channel, input.externalId);
  if (existingLog && existingLog.status !== 'failed') {
    return { action: 'duplicate_ignored' };
  }

  const { extracted } = input;
  if (!extracted.isJobRelated || extracted.intent === 'noise') {
    await store.upsertIngestionLog({
      channel: input.channel,
      externalId: input.externalId,
      status: 'ignored',
      rawPayload: input.rawPayload,
    });
    return { action: 'ignored' };
  }

  const normalizedCompany = normalizeCompanyName(extracted.companyName) || 'unknown';
  const normalizedRole = normalizeRoleTitle(extracted.roleTitle) || 'unknown';
  const canonUrl = input.jobUrl ? canonicalizeJobUrl(input.jobUrl) : null;
  const recentApps = await store.listRecentApplications();

  const dedupe = findMatchingApplication(
    {
      companyName: extracted.companyName,
      companyDomain: extracted.companyDomain,
      roleTitle: extracted.roleTitle,
      jobUrl: canonUrl,
      gmailThreadId: input.gmailThreadId,
      occurredAt: input.occurredAt,
    },
    recentApps
  );

  const lowConfidence = extracted.confidence < 0.75 || dedupe.needsReview;
  const logStatus: IngestStatus = lowConfidence ? 'needs_review' : 'processed';

  if (dedupe.match) {
    const nextStatus = resolveNextStatus(dedupe.match.currentStatus, extracted.statusUpdate);
    const updated = await store.updateApplication(dedupe.match.id, {
      currentStatus: nextStatus,
      jobUrl: dedupe.match.jobUrl ?? canonUrl,
      gmailThreadId: dedupe.match.gmailThreadId ?? input.gmailThreadId ?? null,
      jdRaw: input.jdRaw ?? undefined,
      jdSummary: extracted.jdSummary ?? undefined,
      needsReview: dedupe.match.needsReview || lowConfidence,
    });

    await store.addEvent({
      applicationId: updated.id,
      eventType: extracted.eventType,
      occurredAt: input.occurredAt,
      channel: input.channel,
      externalRef: input.externalId,
      summary: extracted.summary || `Updated via ${input.channel}`,
    });

    await store.upsertIngestionLog({
      channel: input.channel,
      externalId: input.externalId,
      status: logStatus,
      applicationId: updated.id,
      rawPayload: input.rawPayload,
    });

    return { action: 'updated', application: updated };
  }

  const company = await store.upsertCompany({
    name: extracted.companyName,
    normalizedName: normalizedCompany,
    domain: extracted.companyDomain,
  });

  const timeZone = process.env.USER_TIMEZONE || 'UTC';
  const created = await store.createApplication({
    companyId: company.id,
    companyName: company.name,
    normalizedCompany: company.normalizedName,
    companyDomain: company.domain,
    roleTitle: extracted.roleTitle,
    normalizedRole,
    roleCategory: extracted.roleCategory,
    source: extracted.source,
    appliedAt: input.occurredAt,
    appliedMonth: deriveAppliedMonth(input.occurredAt, timeZone),
    currentStatus: extracted.statusUpdate ?? 'applied',
    jobUrl: canonUrl,
    jdRaw: input.jdRaw ?? null,
    jdSummary: extracted.jdSummary,
    gmailThreadId: input.gmailThreadId ?? null,
    needsReview: lowConfidence,
    confidence: extracted.confidence,
  });

  await store.addEvent({
    applicationId: created.id,
    eventType: extracted.eventType,
    occurredAt: input.occurredAt,
    channel: input.channel,
    externalRef: input.externalId,
    summary: extracted.summary || `Captured via ${input.channel}`,
  });

  await store.upsertIngestionLog({
    channel: input.channel,
    externalId: input.externalId,
    status: logStatus,
    applicationId: created.id,
    rawPayload: input.rawPayload,
  });

  return { action: 'created', application: created };
}
```

Create `apps/web/src/app/api/ingest/capture/route.ts`:
```ts
import {
  buildJdPromptInput,
  canonicalizeJobUrl,
  CapturePayloadSchema,
  ExtractedApplicationSchema,
  JD_EXTRACTION_SYSTEM_PROMPT,
} from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/crypto';
import { processIngestCandidate } from '@/lib/ingest-service';
import { extractStructuredJson } from '@/lib/llm';

export async function POST(req: Request) {
  if (!verifyBearerToken(req.headers.get('authorization'), process.env.INGEST_API_KEY)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CapturePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const payload = parsed.data;
  const canonUrl = canonicalizeJobUrl(payload.url);

  try {
    const promptInput = [
      buildJdPromptInput(canonUrl, payload.pageTitle, payload.rawText),
      payload.hints ? `DOM Hints: ${JSON.stringify(payload.hints)}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const extracted = await extractStructuredJson(
      JD_EXTRACTION_SYSTEM_PROMPT,
      promptInput,
      ExtractedApplicationSchema
    );

    const result = await processIngestCandidate({
      channel: 'firefox_ext',
      externalId: canonUrl,
      extracted: {
        ...extracted,
        source: payload.hints?.source ?? extracted.source,
      },
      jobUrl: canonUrl,
      jdRaw: payload.rawText,
      occurredAt: new Date(),
      rawPayload: payload,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Capture failed' },
      { status: 500 }
    );
  }
}
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/web test; pnpm --filter @job-tracker/web typecheck`
Expected: PASS

```bash
git add apps/web/src/lib/llm.ts apps/web/src/lib/ingest-service.ts apps/web/src/app/api/ingest/capture/route.ts apps/web/src/__tests__/ingest-service.test.ts
git commit -m "feat(web): add LLM client, idempotent ingest service, and extension capture API"
```

---

### Task 8: Gmail Incremental Sync Engine, Cron & Manual Sync Routes (`apps/web`)

**Files:**
- Create: `apps/web/src/lib/gmail-sync.ts`
- Create: `apps/web/src/app/api/cron/gmail-sync/route.ts`
- Create: `apps/web/src/app/api/sync/gmail/route.ts`
- Test: `apps/web/src/__tests__/gmail-sync.test.ts`

**Interfaces:**
- Consumes: `db`, `ownerSettings`, `decryptSecret`, `shouldInspectInboxEmail`, `shouldInspectSentEmail`, `buildEmailPromptInput`, `EMAIL_EXTRACTION_SYSTEM_PROMPT`, `ExtractedApplicationSchema`, `extractStructuredJson`, `processIngestCandidate`, `requireOwnerSession`, `verifyBearerToken`
- Produces:
  - `parseGmailMessage(msg: GmailMessagePayload): ParsedGmailMessage`
  - `syncGmailForOwner(deps?: GmailSyncDeps): Promise<{ inspected: number; processed: number; ignored: number; failed: number }>`
  - `POST /api/cron/gmail-sync`
  - `POST /api/sync/gmail`

- [ ] **Step 1: Write failing tests for Gmail message parsing and sync orchestration**

Create `apps/web/src/__tests__/gmail-sync.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { parseGmailMessage, type GmailMessagePayload } from '../lib/gmail-sync';

describe('parseGmailMessage', () => {
  it('extracts headers, direction, body text, and PDF resume attachment presence', () => {
    const raw: GmailMessagePayload = {
      id: 'msg-100',
      threadId: 'thr-200',
      internalDate: String(Date.UTC(2026, 11, 4, 10, 0, 0)),
      labelIds: ['SENT'],
      snippet: 'Hi, applying for Staff Frontend role',
      payload: {
        headers: [
          { name: 'From', value: 'gaurav@gmail.com' },
          { name: 'To', value: 'founder@acme.io' },
          { name: 'Subject', value: 'Application: Staff Frontend Engineer' },
        ],
        parts: [
          {
            mimeType: 'text/plain',
            body: { data: Buffer.from('Attached my resume for Staff Frontend.').toString('base64url') },
          },
          {
            filename: 'Gaurav_Resume.pdf',
            mimeType: 'application/pdf',
            body: { attachmentId: 'att-1' },
          },
        ],
      },
    };

    const parsed = parseGmailMessage(raw);
    expect(parsed.direction).toBe('sent');
    expect(parsed.hasResumeAttachment).toBe(true);
    expect(parsed.body).toContain('Attached my resume');
    expect(parsed.threadId).toBe('thr-200');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/web test`
Expected: FAIL because `../lib/gmail-sync` does not exist.

- [ ] **Step 3: Implement `gmail-sync.ts` and sync API routes**

Create `apps/web/src/lib/gmail-sync.ts`:
```ts
import {
  buildEmailPromptInput,
  EMAIL_EXTRACTION_SYSTEM_PROMPT,
  ExtractedApplicationSchema,
  shouldInspectInboxEmail,
  shouldInspectSentEmail,
} from '@job-tracker/core';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { decryptSecret } from './crypto';
import { drizzleIngestStore, processIngestCandidate } from './ingest-service';
import { extractStructuredJson } from './llm';

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

export interface GmailMessagePayload {
  id: string;
  threadId: string;
  internalDate?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: {
    headers?: Array<{ name: string; value: string }>;
    body?: { data?: string };
    parts?: GmailPart[];
  };
}

export interface ParsedGmailMessage {
  id: string;
  threadId: string;
  direction: 'inbox' | 'sent';
  from: string;
  to: string;
  subject: string;
  snippet: string;
  body: string;
  hasResumeAttachment: boolean;
  occurredAt: Date;
}

function collectParts(part?: GmailPart): { text: string; hasResume: boolean } {
  if (!part) return { text: '', hasResume: false };
  let text = '';
  let hasResume = Boolean(
    part.filename && /\.(pdf|docx?)$/i.test(part.filename)
  );

  if (part.mimeType === 'text/plain' && part.body?.data) {
    text += Buffer.from(part.body.data, 'base64url').toString('utf8') + '\n';
  }
  for (const child of part.parts ?? []) {
    const sub = collectParts(child);
    text += sub.text;
    hasResume = hasResume || sub.hasResume;
  }
  return { text, hasResume };
}

export function parseGmailMessage(msg: GmailMessagePayload): ParsedGmailMessage {
  const headers = msg.payload?.headers ?? [];
  const getHeader = (name: string) =>
    headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

  const labelIds = msg.labelIds ?? [];
  const direction: 'inbox' | 'sent' = labelIds.includes('SENT') ? 'sent' : 'inbox';

  let body = '';
  let hasResumeAttachment = false;
  if (msg.payload?.body?.data) {
    body = Buffer.from(msg.payload.body.data, 'base64url').toString('utf8');
  }
  for (const part of msg.payload?.parts ?? []) {
    const collected = collectParts(part);
    body += collected.text;
    hasResumeAttachment = hasResumeAttachment || collected.hasResume;
  }

  return {
    id: msg.id,
    threadId: msg.threadId,
    direction,
    from: getHeader('From'),
    to: getHeader('To'),
    subject: getHeader('Subject'),
    snippet: msg.snippet ?? '',
    body: body.trim() || msg.snippet || '',
    hasResumeAttachment,
    occurredAt: msg.internalDate ? new Date(Number(msg.internalDate)) : new Date(),
  };
}

async function exchangeRefreshTokenForAccessToken(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    if (res.status === 400 || res.status === 401 || text.includes('invalid_grant')) {
      await db.update(ownerSettings).set({ gmailTokenInvalid: true }).where(eq(ownerSettings.id, 1));
    }
    throw new Error(`Gmail OAuth refresh failed: ${text}`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

async function gmailFetch<T>(accessToken: string, path: string): Promise<{ status: number; data?: T }> {
  const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return { status: res.status };
  return { status: res.status, data: (await res.json()) as T };
}

export async function syncGmailForOwner(): Promise<{
  inspected: number;
  processed: number;
  ignored: number;
  failed: number;
}> {
  const [settings] = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
  if (!settings?.encryptedGmailRefreshToken || !process.env.ENCRYPTION_KEY) {
    throw new Error('Gmail is not connected yet');
  }

  const refreshToken = decryptSecret(
    settings.encryptedGmailRefreshToken,
    process.env.ENCRYPTION_KEY
  );
  const accessToken = await exchangeRefreshTokenForAccessToken(refreshToken);

  const profileRes = await gmailFetch<{ historyId: string }>(accessToken, 'profile');
  const latestHistoryId = profileRes.data?.historyId ?? settings.gmailHistoryId;

  const messageIds = new Set<string>();
  let usedHistory = false;

  if (settings.gmailHistoryId) {
    const hist = await gmailFetch<{
      history?: Array<{ messagesAdded?: Array<{ message: { id: string } }> }>;
    }>(
      accessToken,
      `history?startHistoryId=${encodeURIComponent(settings.gmailHistoryId)}&historyTypes=messageAdded`
    );

    if (hist.status === 200 && hist.data) {
      usedHistory = true;
      for (const h of hist.data.history ?? []) {
        for (const added of h.messagesAdded ?? []) {
          messageIds.add(added.message.id);
        }
      }
    }
  }

  if (!usedHistory) {
    const query = settings.gmailHistoryId ? 'newer_than:2d' : 'newer_than:60d';
    const list = await gmailFetch<{ messages?: Array<{ id: string }> }>(
      accessToken,
      `messages?q=${encodeURIComponent(query)}&maxResults=100`
    );
    for (const m of list.data?.messages ?? []) {
      messageIds.add(m.id);
    }
  }

  let inspected = 0;
  let processed = 0;
  let ignored = 0;
  let failed = 0;

  for (const id of messageIds) {
    const msgRes = await gmailFetch<GmailMessagePayload>(accessToken, `messages/${id}?format=full`);
    if (!msgRes.data) continue;

    const parsed = parseGmailMessage(msgRes.data);
    const channel = parsed.direction === 'sent' ? 'gmail_sent' : 'gmail_inbox';
    const envelope = {
      from: parsed.from,
      to: parsed.to.split(','),
      subject: parsed.subject,
      snippet: parsed.snippet,
      hasResumeAttachment: parsed.hasResumeAttachment,
    };

    const shouldInspect =
      parsed.direction === 'sent'
        ? shouldInspectSentEmail(envelope)
        : shouldInspectInboxEmail(envelope);

    if (!shouldInspect) {
      ignored += 1;
      continue;
    }

    inspected += 1;
    try {
      const prompt = buildEmailPromptInput(
        parsed.direction,
        parsed.subject,
        parsed.from,
        parsed.to,
        parsed.body
      );
      const extracted = await extractStructuredJson(
        EMAIL_EXTRACTION_SYSTEM_PROMPT,
        prompt,
        ExtractedApplicationSchema
      );
      const result = await processIngestCandidate({
        channel,
        externalId: parsed.id,
        extracted,
        gmailThreadId: parsed.threadId,
        occurredAt: parsed.occurredAt,
        rawPayload: {
          id: parsed.id,
          threadId: parsed.threadId,
          subject: parsed.subject,
          from: parsed.from,
          to: parsed.to,
        },
      });
      if (result.action === 'ignored') ignored += 1;
      else processed += 1;
    } catch (err) {
      failed += 1;
      await drizzleIngestStore.upsertIngestionLog({
        channel,
        externalId: parsed.id,
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Extraction failed',
        rawPayload: { id: parsed.id, subject: parsed.subject },
      });
    }
  }

  await db
    .update(ownerSettings)
    .set({
      gmailHistoryId: latestHistoryId ?? settings.gmailHistoryId,
      lastSyncedAt: new Date(),
      gmailTokenInvalid: false,
    })
    .where(eq(ownerSettings.id, 1));

  return { inspected, processed, ignored, failed };
}
```

Create `apps/web/src/app/api/cron/gmail-sync/route.ts`:
```ts
import { NextResponse } from 'next/server';
import { verifyBearerToken } from '@/lib/crypto';
import { syncGmailForOwner } from '@/lib/gmail-sync';

export async function POST(req: Request) {
  if (!verifyBearerToken(req.headers.get('authorization'), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await syncGmailForOwner();
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Sync failed' },
      { status: 500 }
    );
  }
}
```

Create `apps/web/src/app/api/sync/gmail/route.ts`:
```ts
import { NextResponse } from 'next/server';
import { requireOwnerSession } from '@/lib/auth';
import { syncGmailForOwner } from '@/lib/gmail-sync';

export async function POST() {
  const owner = await requireOwnerSession();
  if (!owner) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const summary = await syncGmailForOwner();
    return NextResponse.json(summary);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Sync failed' },
      { status: 500 }
    );
  }
}
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/web test; pnpm --filter @job-tracker/web typecheck`
Expected: PASS

```bash
git add apps/web/src/lib/gmail-sync.ts apps/web/src/app/api/cron/gmail-sync apps/web/src/app/api/sync/gmail apps/web/src/__tests__/gmail-sync.test.ts
git commit -m "feat(web): add Gmail incremental sync engine and cron/manual sync routes"
```

---

### Task 9: AI Capture Agent, Applications CRUD, Analytics & Review Queue APIs (`apps/web`)

**Files:**
- Create: `apps/web/src/lib/agent.ts`
- Create: `apps/web/src/app/api/ingest/agent/route.ts`
- Create: `apps/web/src/app/api/applications/route.ts`
- Create: `apps/web/src/app/api/applications/[id]/route.ts`
- Create: `apps/web/src/app/api/applications/[id]/events/route.ts`
- Create: `apps/web/src/app/api/analytics/route.ts`
- Create: `apps/web/src/app/api/review/route.ts`
- Test: `apps/web/src/__tests__/agent.test.ts`

**Interfaces:**
- Consumes: `requireOwnerSession`, `verifyBearerToken`, `fetchReadablePageText`, `extractStructuredJson`, `processIngestCandidate`, `drizzleIngestStore`, `buildBranchTree`, `computeKpiSummary`, `computeMonthlySeries`, `computeSourceRoi`
- Produces:
  - `detectAgentIntent(input: string, mode: 'auto' | 'ingest' | 'ask'): 'ingest' | 'ask'`
  - `extractFirstUrl(input: string): string | null`
  - `POST /api/ingest/agent`
  - `GET /api/applications`, `POST /api/applications`
  - `GET /api/applications/[id]`, `PATCH /api/applications/[id]`, `DELETE /api/applications/[id]`
  - `POST /api/applications/[id]/events`
  - `GET /api/analytics`
  - `GET /api/review`, `POST /api/review`

- [ ] **Step 1: Write failing tests for agent intent detection and URL extraction**

Create `apps/web/src/__tests__/agent.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { detectAgentIntent, extractFirstUrl } from '../lib/agent';

describe('agent helpers', () => {
  it('extracts first HTTP(S) URL from pasted text', () => {
    expect(extractFirstUrl('Check this out https://linear.app/careers/frontend thanks')).toBe(
      'https://linear.app/careers/frontend'
    );
    expect(extractFirstUrl('Applied via cold email to CTO at Acme')).toBeNull();
  });

  it('classifies analytics questions vs ingest payloads', () => {
    expect(detectAgentIntent('How many companies did I apply to in December?', 'auto')).toBe('ask');
    expect(detectAgentIntent('What roles had the best response rate?', 'auto')).toBe('ask');
    expect(detectAgentIntent('Cold emailed Sarah at Stripe for Staff Frontend', 'auto')).toBe(
      'ingest'
    );
    expect(detectAgentIntent('https://jobs.lever.co/vercel/123', 'auto')).toBe('ingest');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @job-tracker/web test`
Expected: FAIL because `../lib/agent` does not exist.

- [ ] **Step 3: Implement `agent.ts` and all API route handlers**

Create `apps/web/src/lib/agent.ts`:
```ts
import {
  buildJdPromptInput,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
  deriveAppliedMonth,
  ExtractedApplicationSchema,
  JD_EXTRACTION_SYSTEM_PROMPT,
  type ApplicationRecord,
} from '@job-tracker/core';
import crypto from 'node:crypto';
import { z } from 'zod';
import { drizzleIngestStore, processIngestCandidate } from './ingest-service';
import { extractStructuredJson } from './llm';
import { fetchReadablePageText } from './ssrf';

export function extractFirstUrl(input: string): string | null {
  const match = input.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  return match ? match[0] : null;
}

export function detectAgentIntent(
  input: string,
  mode: 'auto' | 'ingest' | 'ask'
): 'ingest' | 'ask' {
  if (mode === 'ingest' || mode === 'ask') return mode;
  const trimmed = input.trim();
  if (extractFirstUrl(trimmed)) return 'ingest';
  if (
    trimmed.length < 240 &&
    (/^(how many|which|what|show|list|compare|count)\b/i.test(trimmed) || trimmed.endsWith('?'))
  ) {
    return 'ask';
  }
  return 'ingest';
}

const AnswerSchema = z.object({
  answer: z.string(),
});

export async function runAgentAction(input: string, mode: 'auto' | 'ingest' | 'ask') {
  const intent = detectAgentIntent(input, mode);

  if (intent === 'ask') {
    const apps: ApplicationRecord[] = await drizzleIngestStore.listRecentApplications();
    const currentMonth = deriveAppliedMonth(new Date(), process.env.USER_TIMEZONE || 'UTC');
    const summary = {
      kpis: computeKpiSummary(apps, currentMonth, 30),
      monthly: computeMonthlySeries(apps),
      sourceRoi: computeSourceRoi(apps),
      recentApplications: apps.slice(0, 60).map((a) => ({
        company: a.companyName,
        role: a.roleTitle,
        roleCategory: a.roleCategory,
        source: a.source,
        month: a.appliedMonth,
        status: a.currentStatus,
      })),
    };

    const result = await extractStructuredJson(
      'Answer the user question accurately using ONLY the provided job tracker JSON analytics. Return JSON {"answer": string}.',
      `Question: ${input}\n\nTracker Data:\n${JSON.stringify(summary)}`,
      AnswerSchema
    );

    return { type: 'answer' as const, answer: result.answer };
  }

  const url = extractFirstUrl(input);
  let rawText = input;
  let pageTitle: string | null = null;

  if (url && input.replace(url, '').trim().length < 40) {
    const fetched = await fetchReadablePageText(url);
    if (!fetched.ok) {
      if (fetched.blocked) {
        return {
          type: 'blocked_url' as const,
          message: `This site blocked automated fetching (${fetched.reason}). Use the Firefox extension on the open tab or paste the JD text directly.`,
        };
      }
      return {
        type: 'error' as const,
        message: `Could not fetch URL: ${fetched.reason}`,
      };
    }
    rawText = fetched.text;
    pageTitle = fetched.title;
  }

  const extracted = await extractStructuredJson(
    JD_EXTRACTION_SYSTEM_PROMPT,
    buildJdPromptInput(url, pageTitle, rawText),
    ExtractedApplicationSchema
  );

  const hash = crypto.createHash('sha256').update(url ?? rawText).digest('hex').slice(0, 24);
  const result = await processIngestCandidate({
    channel: 'agent_paste',
    externalId: url ?? `agent:${hash}`,
    extracted,
    jobUrl: url,
    jdRaw: rawText,
    occurredAt: new Date(),
    rawPayload: { input, url },
  });

  return { type: 'ingest' as const, ...result };
}
```

Create `apps/web/src/app/api/ingest/agent/route.ts`:
```ts
import { AgentRequestSchema } from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { runAgentAction } from '@/lib/agent';
import { requireOwnerSession } from '@/lib/auth';
import { verifyBearerToken } from '@/lib/crypto';

export async function POST(req: Request) {
  const session = await requireOwnerSession();
  const hasToken = verifyBearerToken(req.headers.get('authorization'), process.env.INGEST_API_KEY);
  if (!session && !hasToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = AgentRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  try {
    const result = await runAgentAction(parsed.data.input, parsed.data.mode);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Agent request failed' },
      { status: 500 }
    );
  }
}
```

Create `apps/web/src/app/api/applications/route.ts`:
```ts
import {
  ApplicationSourceSchema,
  ApplicationStatusSchema,
  deriveAppliedMonth,
  normalizeCompanyName,
  normalizeRoleTitle,
  RoleCategorySchema,
} from '@job-tracker/core';
import { desc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';
import { drizzleIngestStore } from '@/lib/ingest-service';

const CreateManualSchema = z.object({
  companyName: z.string().min(1),
  roleTitle: z.string().min(1),
  roleCategory: RoleCategorySchema.default('other'),
  source: ApplicationSourceSchema.default('other'),
  currentStatus: ApplicationStatusSchema.default('applied'),
  jobUrl: z.string().url().optional().nullable(),
  appliedAt: z.string().datetime().optional(),
  note: z.string().optional(),
});

export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db
    .select({
      id: applications.id,
      companyId: applications.companyId,
      companyName: companies.name,
      normalizedCompany: companies.normalizedName,
      companyDomain: companies.domain,
      roleTitle: applications.roleTitle,
      normalizedRole: applications.normalizedRole,
      roleCategory: applications.roleCategory,
      source: applications.source,
      appliedAt: applications.appliedAt,
      appliedMonth: applications.appliedMonth,
      currentStatus: applications.currentStatus,
      jobUrl: applications.jobUrl,
      jdSummary: applications.jdSummary,
      gmailThreadId: applications.gmailThreadId,
      needsReview: applications.needsReview,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .orderBy(desc(applications.appliedAt));

  return NextResponse.json({ applications: rows });
}

export async function POST(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = CreateManualSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const data = parsed.data;
  const appliedAt = data.appliedAt ? new Date(data.appliedAt) : new Date();
  const company = await drizzleIngestStore.upsertCompany({
    name: data.companyName,
    normalizedName: normalizeCompanyName(data.companyName) || 'unknown',
    domain: null,
  });

  const created = await drizzleIngestStore.createApplication({
    companyId: company.id,
    companyName: company.name,
    normalizedCompany: company.normalizedName,
    companyDomain: company.domain,
    roleTitle: data.roleTitle,
    normalizedRole: normalizeRoleTitle(data.roleTitle),
    roleCategory: data.roleCategory,
    source: data.source,
    appliedAt,
    appliedMonth: deriveAppliedMonth(appliedAt, process.env.USER_TIMEZONE || 'UTC'),
    currentStatus: data.currentStatus,
    jobUrl: data.jobUrl ?? null,
    jdRaw: null,
    jdSummary: null,
    gmailThreadId: null,
    needsReview: false,
    confidence: 1.0,
  });

  await db.insert(applicationEvents).values({
    applicationId: created.id,
    eventType: 'applied',
    occurredAt: appliedAt,
    channel: 'manual',
    summary: data.note || 'Manually added',
  });

  return NextResponse.json({ application: created }, { status: 201 });
}
```

Create `apps/web/src/app/api/applications/[id]/route.ts`:
```ts
import { ApplicationStatusSchema, RoleCategorySchema } from '@job-tracker/core';
import { asc, eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

const PatchSchema = z.object({
  currentStatus: ApplicationStatusSchema.optional(),
  roleCategory: RoleCategorySchema.optional(),
  roleTitle: z.string().min(1).optional(),
  needsReview: z.boolean().optional(),
});

export async function GET(_: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const [app] = await db
    .select({
      id: applications.id,
      companyId: applications.companyId,
      companyName: companies.name,
      roleTitle: applications.roleTitle,
      roleCategory: applications.roleCategory,
      source: applications.source,
      appliedAt: applications.appliedAt,
      appliedMonth: applications.appliedMonth,
      currentStatus: applications.currentStatus,
      jobUrl: applications.jobUrl,
      jdRaw: applications.jdRaw,
      jdSummary: applications.jdSummary,
      needsReview: applications.needsReview,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .where(eq(applications.id, id));

  if (!app) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const events = await db
    .select()
    .from(applicationEvents)
    .where(eq(applicationEvents.applicationId, id))
    .orderBy(asc(applicationEvents.occurredAt));

  return NextResponse.json({ application: app, events });
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const [updated] = await db
    .update(applications)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(applications.id, id))
    .returning();

  if (!updated) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  if (parsed.data.currentStatus) {
    await db.insert(applicationEvents).values({
      applicationId: id,
      eventType: 'note',
      occurredAt: new Date(),
      channel: 'manual',
      summary: `Status manually set to ${parsed.data.currentStatus}`,
    });
  }

  return NextResponse.json({ application: updated });
}

export async function DELETE(_: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  await db.delete(applications).where(eq(applications.id, id));
  return NextResponse.json({ deleted: true });
}
```

Create `apps/web/src/app/api/applications/[id]/events/route.ts`:
```ts
import { EventTypeSchema } from '@job-tracker/core';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

const AddEventSchema = z.object({
  eventType: EventTypeSchema.default('note'),
  summary: z.string().min(1),
});

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  const parsed = AddEventSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const [event] = await db
    .insert(applicationEvents)
    .values({
      applicationId: id,
      eventType: parsed.data.eventType,
      occurredAt: new Date(),
      channel: 'manual',
      summary: parsed.data.summary,
    })
    .returning();

  return NextResponse.json({ event }, { status: 201 });
}
```

Create `apps/web/src/app/api/analytics/route.ts`:
```ts
import {
  BranchDimensionSchema,
  buildBranchTree,
  computeKpiSummary,
  computeMonthlySeries,
  computeSourceRoi,
  deriveAppliedMonth,
  type BranchDimension,
} from '@job-tracker/core';
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/db';
import { ownerSettings } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';
import { drizzleIngestStore } from '@/lib/ingest-service';

export async function GET(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const rawDims = url.searchParams.get('dimensions');
  let dimensions: BranchDimension[] = ['appliedMonth', 'roleCategory', 'company'];
  if (rawDims) {
    const parsed = rawDims
      .split(',')
      .map((d) => BranchDimensionSchema.safeParse(d.trim()))
      .filter((r) => r.success)
      .map((r) => r.data);
    if (parsed.length > 0) dimensions = parsed;
  }

  const apps = await drizzleIngestStore.listRecentApplications();
  const [settings] = await db.select().from(ownerSettings).where(eq(ownerSettings.id, 1));
  const currentMonth = deriveAppliedMonth(new Date(), process.env.USER_TIMEZONE || 'UTC');

  return NextResponse.json({
    kpis: computeKpiSummary(apps, currentMonth, settings?.monthlyTargetApps ?? 30),
    branchTree: buildBranchTree(apps, dimensions),
    monthlySeries: computeMonthlySeries(apps),
    sourceRoi: computeSourceRoi(apps),
    dimensions,
    syncStatus: {
      gmailConnected: Boolean(settings?.encryptedGmailRefreshToken),
      gmailTokenInvalid: settings?.gmailTokenInvalid ?? false,
      lastSyncedAt: settings?.lastSyncedAt ?? null,
    },
  });
}
```

Create `apps/web/src/app/api/review/route.ts`:
```ts
import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { applicationEvents, applications, companies } from '@/db/schema';
import { requireOwnerSession } from '@/lib/auth';

const ReviewActionSchema = z.object({
  applicationId: z.string().uuid(),
  action: z.enum(['confirm', 'dismiss', 'merge']),
  mergeIntoId: z.string().uuid().optional(),
});

export async function GET() {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = await db
    .select({
      id: applications.id,
      companyName: companies.name,
      roleTitle: applications.roleTitle,
      roleCategory: applications.roleCategory,
      source: applications.source,
      appliedMonth: applications.appliedMonth,
      currentStatus: applications.currentStatus,
      confidence: applications.confidence,
    })
    .from(applications)
    .innerJoin(companies, eq(applications.companyId, companies.id))
    .where(eq(applications.needsReview, true));

  return NextResponse.json({ items: rows });
}

export async function POST(req: Request) {
  const owner = await requireOwnerSession();
  if (!owner) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = ReviewActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { applicationId, action, mergeIntoId } = parsed.data;
  if (action === 'confirm') {
    await db
      .update(applications)
      .set({ needsReview: false, updatedAt: new Date() })
      .where(eq(applications.id, applicationId));
  } else if (action === 'dismiss') {
    await db.delete(applications).where(eq(applications.id, applicationId));
  } else if (action === 'merge' && mergeIntoId) {
    await db
      .update(applicationEvents)
      .set({ applicationId: mergeIntoId })
      .where(eq(applicationEvents.applicationId, applicationId));
    await db.delete(applications).where(eq(applications.id, applicationId));
  }

  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 4: Run tests and commit**

Run: `pnpm --filter @job-tracker/web test; pnpm --filter @job-tracker/web typecheck`
Expected: PASS

```bash
git add apps/web/src/lib/agent.ts apps/web/src/app/api apps/web/src/__tests__/agent.test.ts
git commit -m "feat(web): add agent capture, applications CRUD, analytics, and review APIs"
```

---

### Task 10: Dashboard UI — Branch Explorer, Flow Graph, Timeline Drawer & Monthly Charts (`apps/web`)

**Files:**
- Create: `apps/web/src/app/globals.css`
- Create: `apps/web/src/app/layout.tsx`
- Create: `apps/web/src/app/page.tsx`
- Create: `apps/web/src/components/kpi-strip.tsx`
- Create: `apps/web/src/components/branch-tree-table.tsx`
- Create: `apps/web/src/components/branch-flow-graph.tsx`
- Create: `apps/web/src/components/branch-explorer.tsx`
- Create: `apps/web/src/components/application-drawer.tsx`
- Create: `apps/web/src/components/monthly-charts.tsx`
- Create: `apps/web/src/components/agent-capture-drawer.tsx`
- Create: `apps/web/src/components/review-queue-drawer.tsx`
- Create: `apps/web/src/components/dashboard-shell.tsx`

**Interfaces:**
- Consumes: `BranchTreeNode`, `BranchDimension`, `ApplicationRecord`, `ApplicationStatus`, `RoleCategory`, `/api/analytics`, `/api/applications/[id]`, `/api/ingest/agent`, `/api/sync/gmail`, `/api/review`
- Produces: Complete private dashboard UI with Tree Table + Visual Flow Graph, Application Timeline Drawer, Monthly Stacked Bar Chart, Source ROI Table, Quick Add/Ask Agent Drawer, and Review Queue Drawer.

- [ ] **Step 1: Add global styles, root layout, and auth gate in `page.tsx`**

Create `apps/web/src/app/globals.css`:
```css
@import "tailwindcss";
```

Create `apps/web/src/app/layout.tsx`:
```tsx
import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BranchTrack — Job Application Tracker',
  description: 'Personal job application tracker with branch analytics & automation',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">{children}</body>
    </html>
  );
}
```

Create `apps/web/src/app/page.tsx`:
```tsx
import { requireOwnerSession, signIn } from '@/lib/auth';
import { DashboardShell } from '@/components/dashboard-shell';

export default async function HomePage() {
  const owner = await requireOwnerSession();

  if (!owner) {
    return (
      <main className="flex min-h-screen items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900 p-8 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">BranchTrack</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Private job application tracker. Sign in with your owner Google account to connect
            Gmail and view your analytics.
          </p>
          <form
            action={async () => {
              'use server';
              await signIn('google');
            }}
            className="mt-6"
          >
            <button
              type="submit"
              className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-medium text-zinc-950 hover:bg-emerald-400"
            >
              Sign in with Google
            </button>
          </form>
        </div>
      </main>
    );
  }

  return <DashboardShell ownerEmail={owner.email} />;
}
```

- [ ] **Step 2: Create KPI strip, Branch Tree Table, and Visual Branch Flow Graph**

Create `apps/web/src/components/kpi-strip.tsx`:
```tsx
'use client';

interface KpiSummary {
  uniqueCompanies: number;
  totalApplications: number;
  currentMonthApps: number;
  currentMonthCompanies: number;
  monthlyTarget: number;
  responseRate: number;
  activePipeline: number;
}

export function KpiStrip({ kpis }: { kpis: KpiSummary }) {
  const cards = [
    {
      label: 'Unique Companies',
      value: String(kpis.uniqueCompanies),
      sub: `${kpis.totalApplications} total applications`,
    },
    {
      label: 'This Month',
      value: `${kpis.currentMonthApps} / ${kpis.monthlyTarget}`,
      sub: `${kpis.currentMonthCompanies} unique companies`,
    },
    {
      label: 'Response Rate',
      value: `${Math.round(kpis.responseRate * 100)}%`,
      sub: 'Screens, OAs, interviews & offers',
    },
    {
      label: 'Active Pipeline',
      value: String(kpis.activePipeline),
      sub: 'Excluding rejected / ghosted',
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.label}
          className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4"
        >
          <div className="text-xs font-medium uppercase tracking-wider text-zinc-400">
            {card.label}
          </div>
          <div className="mt-1 text-2xl font-semibold text-zinc-100">{card.value}</div>
          <div className="mt-1 text-xs text-zinc-500">{card.sub}</div>
        </div>
      ))}
    </div>
  );
}
```

Create `apps/web/src/components/branch-tree-table.tsx`:
```tsx
'use client';

import type { BranchTreeNode } from '@job-tracker/core';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';

function NodeRow({
  node,
  depth,
  onSelectApp,
}: {
  node: BranchTreeNode;
  depth: number;
  onSelectApp: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 2);
  const isLeaf = node.dimension === 'application' && node.application;

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          if (isLeaf && node.application) onSelectApp(node.application.id);
          else setExpanded((v) => !v);
        }}
        style={{ paddingLeft: `${depth * 20 + 12}px` }}
        className="flex w-full items-center justify-between border-b border-zinc-800/70 py-2.5 pr-4 text-left text-sm hover:bg-zinc-800/40"
      >
        <div className="flex items-center gap-2">
          {!isLeaf ? (
            expanded ? (
              <ChevronDown className="h-4 w-4 text-zinc-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-zinc-400" />
            )
          ) : (
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
          )}
          <span className={isLeaf ? 'text-zinc-200' : 'font-medium text-zinc-100'}>
            {node.label}
          </span>
          {isLeaf && node.application && (
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-xs text-zinc-400">
              {node.application.source}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-zinc-400">
          {isLeaf && node.application ? (
            <span className="rounded-full border border-zinc-700 px-2 py-0.5 text-zinc-200">
              {node.application.currentStatus}
            </span>
          ) : (
            <>
              <span>{node.totalApps} apps</span>
              <span>{node.uniqueCompanies} companies</span>
              <span className="text-emerald-400">{node.responseCount} responses</span>
            </>
          )}
        </div>
      </button>

      {!isLeaf && expanded && (
        <div>
          {node.children.map((child) => (
            <NodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              onSelectApp={onSelectApp}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function BranchTreeTable({
  nodes,
  onSelectApp,
}: {
  nodes: BranchTreeNode[];
  onSelectApp: (id: string) => void;
}) {
  if (nodes.length === 0) {
    return (
      <div className="p-8 text-center text-sm text-zinc-500">
        No applications yet. Sync Gmail, use the Firefox extension, or paste a JD into Ask Agent.
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/50">
      {nodes.map((node) => (
        <NodeRow key={node.id} node={node} depth={0} onSelectApp={onSelectApp} />
      ))}
    </div>
  );
}
```

Create `apps/web/src/components/branch-flow-graph.tsx`:
```tsx
'use client';

import dagre from '@dagrejs/dagre';
import type { BranchTreeNode } from '@job-tracker/core';
import {
  Background,
  Controls,
  type Edge,
  type Node,
  ReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useMemo } from 'react';

function flattenTreeToFlow(tree: BranchTreeNode[]): { nodes: Node[]; edges: Edge[] } {
  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));
  g.setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 72 });

  const rawNodes: Node[] = [];
  const edges: Edge[] = [];

  function walk(node: BranchTreeNode, parentId: string | null) {
    const isLeaf = node.dimension === 'application';
    const label = isLeaf
      ? `${node.label} (${node.application?.currentStatus ?? 'applied'})`
      : `${node.label}\n${node.totalApps} apps · ${node.uniqueCompanies} cos`;

    g.setNode(node.id, { width: 220, height: 52 });
    rawNodes.push({
      id: node.id,
      position: { x: 0, y: 0 },
      data: { label, applicationId: node.application?.id },
      style: {
        background: isLeaf ? '#18181b' : '#09090b',
        color: '#f4f4f5',
        border: isLeaf ? '1px solid #10b981' : '1px solid #3f3f46',
        borderRadius: 10,
        fontSize: 12,
        padding: 8,
        width: 220,
        whiteSpace: 'pre-line',
      },
    });

    if (parentId) {
      g.setEdge(parentId, node.id);
      edges.push({ id: `${parentId}->${node.id}`, source: parentId, target: node.id });
    }

    for (const child of node.children.slice(0, 15)) {
      walk(child, node.id);
    }
  }

  for (const root of tree.slice(0, 6)) {
    walk(root, null);
  }

  dagre.layout(g);
  const nodes = rawNodes.map((n) => {
    const pos = g.node(n.id);
    return { ...n, position: { x: pos.x - 110, y: pos.y - 26 } };
  });

  return { nodes, edges };
}

export function BranchFlowGraph({
  nodes: tree,
  onSelectApp,
}: {
  nodes: BranchTreeNode[];
  onSelectApp: (id: string) => void;
}) {
  const { nodes, edges } = useMemo(() => flattenTreeToFlow(tree), [tree]);

  return (
    <div className="h-[520px] w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        fitView
        onNodeClick={(_, node) => {
          const appId = node.data?.applicationId as string | undefined;
          if (appId) onSelectApp(appId);
        }}
      >
        <Background color="#27272a" gap={20} />
        <Controls />
      </ReactFlow>
    </div>
  );
}
```

Create `apps/web/src/components/branch-explorer.tsx`:
```tsx
'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import { useState } from 'react';
import { BranchFlowGraph } from './branch-flow-graph';
import { BranchTreeTable } from './branch-tree-table';

const PRESETS: Array<{ label: string; dims: BranchDimension[] }> = [
  { label: 'Month → Role → Company', dims: ['appliedMonth', 'roleCategory', 'company'] },
  { label: 'Month → Source → Company', dims: ['appliedMonth', 'source', 'company'] },
  { label: 'Company → Role → Month', dims: ['company', 'roleCategory', 'appliedMonth'] },
];

export function BranchExplorer({
  tree,
  activeDims,
  onChangeDims,
  onSelectApp,
}: {
  tree: BranchTreeNode[];
  activeDims: BranchDimension[];
  onChangeDims: (dims: BranchDimension[]) => void;
  onSelectApp: (id: string) => void;
}) {
  const [viewMode, setViewMode] = useState<'tree' | 'graph'>('tree');
  const activeKey = activeDims.join(',');

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-zinc-200">Branch Hierarchy:</span>
          {PRESETS.map((preset) => {
            const selected = preset.dims.join(',') === activeKey;
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onChangeDims(preset.dims)}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                  selected
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'border border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <div className="flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setViewMode('tree')}
            className={`rounded-md px-3 py-1 ${
              viewMode === 'tree' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
            }`}
          >
            Branch Tree
          </button>
          <button
            type="button"
            onClick={() => setViewMode('graph')}
            className={`rounded-md px-3 py-1 ${
              viewMode === 'graph' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400'
            }`}
          >
            Visual Graph
          </button>
        </div>
      </div>

      {viewMode === 'tree' ? (
        <BranchTreeTable nodes={tree} onSelectApp={onSelectApp} />
      ) : (
        <BranchFlowGraph nodes={tree} onSelectApp={onSelectApp} />
      )}
    </section>
  );
}
```

- [ ] **Step 3: Create Monthly Charts, Application Timeline Drawer, Agent Drawer, Review Drawer & Dashboard Shell**

Create `apps/web/src/components/monthly-charts.tsx`:
```tsx
'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

interface MonthlySeriesItem {
  month: string;
  totalApps: number;
  uniqueCompanies: number;
}

interface SourceRoiItem {
  source: string;
  totalApps: number;
  uniqueCompanies: number;
  responseCount: number;
  responseRate: number;
  interviewCount: number;
  offerCount: number;
}

export function MonthlyCharts({
  monthlySeries,
  sourceRoi,
}: {
  monthlySeries: MonthlySeriesItem[];
  sourceRoi: SourceRoiItem[];
}) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <h3 className="text-sm font-semibold text-zinc-200">
          Monthly Applications vs Unique Companies
        </h3>
        <div className="mt-4 h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={monthlySeries}>
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
              <XAxis dataKey="month" stroke="#a1a1aa" fontSize={12} />
              <YAxis stroke="#a1a1aa" fontSize={12} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#18181b',
                  border: '1px solid #3f3f46',
                  borderRadius: 8,
                }}
              />
              <Bar dataKey="totalApps" name="Applications" fill="#10b981" radius={[4, 4, 0, 0]} />
              <Bar
                dataKey="uniqueCompanies"
                name="Unique Companies"
                fill="#38bdf8"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <h3 className="text-sm font-semibold text-zinc-200">Source Effectiveness</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800 text-zinc-400">
              <tr>
                <th className="py-2">Source</th>
                <th className="py-2">Apps</th>
                <th className="py-2">Companies</th>
                <th className="py-2">Response</th>
                <th className="py-2">Interviews</th>
                <th className="py-2">Offers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-zinc-200">
              {sourceRoi.map((row) => (
                <tr key={row.source}>
                  <td className="py-2 font-medium">{row.source}</td>
                  <td className="py-2">{row.totalApps}</td>
                  <td className="py-2">{row.uniqueCompanies}</td>
                  <td className="py-2">{Math.round(row.responseRate * 100)}%</td>
                  <td className="py-2">{row.interviewCount}</td>
                  <td className="py-2">{row.offerCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
```

Create `apps/web/src/components/application-drawer.tsx`:
```tsx
'use client';

import { ApplicationStatusSchema, type ApplicationStatus } from '@job-tracker/core';
import { ExternalLink, X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ApplicationDetail {
  id: string;
  companyName: string;
  roleTitle: string;
  roleCategory: string;
  source: string;
  appliedMonth: string;
  currentStatus: ApplicationStatus;
  jobUrl: string | null;
  jdSummary: { summary: string; skills: string[]; location: string | null } | null;
}

interface TimelineEvent {
  id: string;
  eventType: string;
  occurredAt: string;
  channel: string;
  summary: string;
}

export function ApplicationDrawer({
  applicationId,
  onClose,
  onUpdated,
}: {
  applicationId: string | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [app, setApp] = useState<ApplicationDetail | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!applicationId) return;
    fetch(`/api/applications/${applicationId}`)
      .then((r) => r.json())
      .then((data) => {
        setApp(data.application);
        setEvents(data.events ?? []);
      });
  }, [applicationId]);

  if (!applicationId || !app) return null;

  async function updateStatus(status: ApplicationStatus) {
    await fetch(`/api/applications/${app!.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentStatus: status }),
    });
    const refreshed = await fetch(`/api/applications/${app!.id}`).then((r) => r.json());
    setApp(refreshed.application);
    setEvents(refreshed.events ?? []);
    onUpdated();
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    await fetch(`/api/applications/${app!.id}/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventType: 'note', summary: note.trim() }),
    });
    setNote('');
    const refreshed = await fetch(`/api/applications/${app!.id}`).then((r) => r.json());
    setEvents(refreshed.events ?? []);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-lg overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-xs text-zinc-400">
              {app.companyName} · {app.appliedMonth} · {app.source}
            </div>
            <h2 className="mt-1 text-xl font-semibold text-zinc-100">{app.roleTitle}</h2>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <select
            value={app.currentStatus}
            onChange={(e) => updateStatus(e.target.value as ApplicationStatus)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-100"
          >
            {ApplicationStatusSchema.options.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {app.jobUrl && (
            <a
              href={app.jobUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline"
            >
              Open Job Posting <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>

        {app.jdSummary && (
          <div className="mt-5 rounded-lg border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
            <p className="text-zinc-300">{app.jdSummary.summary}</p>
            {app.jdSummary.skills.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {app.jdSummary.skills.map((skill) => (
                  <span
                    key={skill}
                    className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
                  >
                    {skill}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Stage Branch Timeline
          </h3>
          <ol className="mt-3 space-y-3 border-l border-zinc-800 pl-4">
            {events.map((ev) => (
              <li key={ev.id} className="relative">
                <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500" />
                <div className="text-xs text-zinc-400">
                  {new Date(ev.occurredAt).toLocaleString()} · {ev.channel} · {ev.eventType}
                </div>
                <div className="mt-0.5 text-sm text-zinc-200">{ev.summary}</div>
              </li>
            ))}
          </ol>

          <form onSubmit={addNote} className="mt-4 flex gap-2">
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add interview note or follow-up..."
              className="flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-100"
            />
            <button
              type="submit"
              className="rounded-lg bg-zinc-800 px-3 py-2 text-sm text-zinc-100 hover:bg-zinc-700"
            >
              Add
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
```

Create `apps/web/src/components/agent-capture-drawer.tsx`:
```tsx
'use client';

import { Sparkles, X } from 'lucide-react';
import { useState } from 'react';

export function AgentCaptureDrawer({
  open,
  onClose,
  onIngested,
}: {
  open: boolean;
  onClose: () => void;
  onIngested: () => void;
}) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<string | null>(null);

  if (!open) return null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim()) return;
    setLoading(true);
    setResponse(null);
    try {
      const res = await fetch('/api/ingest/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, mode: 'auto' }),
      });
      const data = await res.json();
      if (data.type === 'answer') {
        setResponse(data.answer);
      } else if (data.type === 'blocked_url') {
        setResponse(data.message);
      } else if (data.type === 'ingest' && data.application) {
        setResponse(
          `${data.action.toUpperCase()}: ${data.application.companyName} — ${data.application.roleTitle} (${data.application.currentStatus})`
        );
        setInput('');
        onIngested();
      } else {
        setResponse(data.error || data.message || 'Done');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Sparkles className="h-4 w-4 text-emerald-400" /> Quick Add / Ask Agent
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={submit} className="mt-4 space-y-3">
          <textarea
            rows={5}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste a job URL, full JD text, cold email note, or ask: 'How many companies did I apply to last month?'"
            className="w-full rounded-lg border border-zinc-700 bg-zinc-900 p-3 text-sm text-zinc-100"
          />
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={loading}
              className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {loading ? 'Working...' : 'Run Agent'}
            </button>
          </div>
        </form>

        {response && (
          <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900 p-3 text-sm text-zinc-200">
            {response}
          </div>
        )}
      </div>
    </div>
  );
}
```

Create `apps/web/src/components/review-queue-drawer.tsx`:
```tsx
'use client';

import { X } from 'lucide-react';
import { useEffect, useState } from 'react';

interface ReviewItem {
  id: string;
  companyName: string;
  roleTitle: string;
  source: string;
  appliedMonth: string;
  confidence: number;
}

export function ReviewQueueDrawer({
  open,
  onClose,
  onChanged,
}: {
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<ReviewItem[]>([]);

  async function load() {
    const res = await fetch('/api/review');
    const data = await res.json();
    setItems(data.items ?? []);
  }

  useEffect(() => {
    if (open) load();
  }, [open]);

  if (!open) return null;

  async function act(applicationId: string, action: 'confirm' | 'dismiss') {
    await fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ applicationId, action }),
    });
    await load();
    onChanged();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60">
      <div className="h-full w-full max-w-md overflow-y-auto border-l border-zinc-800 bg-zinc-950 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-zinc-100">Needs Review ({items.length})</h2>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-zinc-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {items.length === 0 && (
            <p className="text-sm text-zinc-500">All caught up—no low-confidence captures.</p>
          )}
          {items.map((item) => (
            <div key={item.id} className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
              <div className="text-sm font-medium text-zinc-100">
                {item.companyName} — {item.roleTitle}
              </div>
              <div className="mt-1 text-xs text-zinc-400">
                {item.source} · {item.appliedMonth} · confidence {Math.round(item.confidence * 100)}%
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => act(item.id, 'confirm')}
                  className="rounded bg-emerald-500 px-2.5 py-1 text-xs font-medium text-zinc-950"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => act(item.id, 'dismiss')}
                  className="rounded bg-zinc-800 px-2.5 py-1 text-xs text-zinc-300"
                >
                  Dismiss
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
```

Create `apps/web/src/components/dashboard-shell.tsx`:
```tsx
'use client';

import type { BranchDimension, BranchTreeNode } from '@job-tracker/core';
import { RefreshCw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { AgentCaptureDrawer } from './agent-capture-drawer';
import { ApplicationDrawer } from './application-drawer';
import { BranchExplorer } from './branch-explorer';
import { KpiStrip } from './kpi-strip';
import { MonthlyCharts } from './monthly-charts';
import { ReviewQueueDrawer } from './review-queue-drawer';

interface AnalyticsResponse {
  kpis: {
    uniqueCompanies: number;
    totalApplications: number;
    currentMonthApps: number;
    currentMonthCompanies: number;
    monthlyTarget: number;
    responseRate: number;
    activePipeline: number;
  };
  branchTree: BranchTreeNode[];
  monthlySeries: Array<{ month: string; totalApps: number; uniqueCompanies: number }>;
  sourceRoi: Array<{
    source: string;
    totalApps: number;
    uniqueCompanies: number;
    responseCount: number;
    responseRate: number;
    interviewCount: number;
    offerCount: number;
  }>;
  syncStatus: {
    gmailConnected: boolean;
    gmailTokenInvalid: boolean;
    lastSyncedAt: string | null;
  };
}

export function DashboardShell({ ownerEmail }: { ownerEmail: string }) {
  const [dims, setDims] = useState<BranchDimension[]>(['appliedMonth', 'roleCategory', 'company']);
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [agentOpen, setAgentOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const loadAnalytics = useCallback(async (dimensions: BranchDimension[]) => {
    const res = await fetch(`/api/analytics?dimensions=${dimensions.join(',')}`);
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    loadAnalytics(dims);
  }, [dims, loadAnalytics]);

  async function syncGmail() {
    setSyncing(true);
    try {
      await fetch('/api/sync/gmail', { method: 'POST' });
      await loadAnalytics(dims);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">BranchTrack</h1>
          <p className="text-xs text-zinc-400">Signed in as {ownerEmail}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setReviewOpen(true)}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
          >
            Review Queue
          </button>
          <button
            type="button"
            onClick={syncGmail}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing Gmail...' : 'Sync Gmail'}
          </button>
          <button
            type="button"
            onClick={() => setAgentOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-medium text-zinc-950 hover:bg-emerald-400"
          >
            <Sparkles className="h-3.5 w-3.5" /> Quick Add / Ask Agent
          </button>
        </div>
      </header>

      {data?.syncStatus.gmailTokenInvalid && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/30 p-3 text-sm text-amber-200">
          Your Gmail refresh token expired or was revoked. Sign out and sign back in with Google to
          reconnect Gmail sync.
        </div>
      )}

      {data && (
        <>
          <KpiStrip kpis={data.kpis} />
          <BranchExplorer
            tree={data.branchTree}
            activeDims={dims}
            onChangeDims={setDims}
            onSelectApp={setSelectedAppId}
          />
          <MonthlyCharts monthlySeries={data.monthlySeries} sourceRoi={data.sourceRoi} />
        </>
      )}

      <ApplicationDrawer
        applicationId={selectedAppId}
        onClose={() => setSelectedAppId(null)}
        onUpdated={() => loadAnalytics(dims)}
      />
      <AgentCaptureDrawer
        open={agentOpen}
        onClose={() => setAgentOpen(false)}
        onIngested={() => loadAnalytics(dims)}
      />
      <ReviewQueueDrawer
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        onChanged={() => loadAnalytics(dims)}
      />
    </div>
  );
}
```

- [ ] **Step 4: Typecheck, verify tests, and commit**

Run: `pnpm --filter @job-tracker/web typecheck; pnpm --filter @job-tracker/web test`
Expected: PASS

```bash
git add apps/web/src/app/globals.css apps/web/src/app/layout.tsx apps/web/src/app/page.tsx apps/web/src/components
git commit -m "feat(web): add Branch Explorer, Flow Graph, timeline drawer, and monthly charts UI"
```

---

### Task 11: Firefox WebExtension & Scheduled Gmail Sync Workflow (`apps/extension` + `.github/workflows`)

**Files:**
- Create: `apps/extension/package.json`
- Create: `apps/extension/tsconfig.json`
- Create: `apps/extension/wxt.config.ts`
- Create: `apps/extension/vitest.config.ts`
- Create: `apps/extension/src/extractors/types.ts`
- Create: `apps/extension/src/extractors/linkedin.ts`
- Create: `apps/extension/src/extractors/wellfound.ts`
- Create: `apps/extension/src/extractors/ats.ts`
- Create: `apps/extension/src/extractors/universal.ts`
- Create: `apps/extension/src/extractors/index.ts`
- Create: `apps/extension/entrypoints/content.ts`
- Create: `apps/extension/entrypoints/background.ts`
- Create: `apps/extension/entrypoints/popup/index.html`
- Create: `apps/extension/entrypoints/popup/main.ts`
- Create: `apps/extension/entrypoints/options/index.html`
- Create: `apps/extension/entrypoints/options/main.ts`
- Create: `.github/workflows/gmail-sync.yml`
- Test: `apps/extension/src/__tests__/extractors.test.ts`

**Interfaces:**
- Consumes: `@job-tracker/core` (`CapturePayload`), `POST /api/ingest/capture`, `PATCH /api/applications/[id]`
- Produces:
  - `extractPageSnapshot(doc: Document, url: string): CapturePayload`
  - Firefox WebExtension bundle (`pnpm --filter @job-tracker/extension build:firefox`)
  - 20-minute cron GitHub Action calling `/api/cron/gmail-sync`

- [ ] **Step 1: Scaffold `apps/extension` config files**

Create `apps/extension/package.json`:
```json
{
  "name": "@job-tracker/extension",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev:firefox": "wxt -b firefox",
    "build:firefox": "wxt build -b firefox",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@job-tracker/core": "workspace:*"
  },
  "devDependencies": {
    "jsdom": "^25.0.1",
    "typescript": "^5.7.2",
    "vitest": "^2.1.8",
    "wxt": "^0.19.18"
  }
}
```

Create `apps/extension/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "noEmit": true,
    "lib": ["DOM", "ES2022"],
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "entrypoints/**/*.ts", "wxt.config.ts"]
}
```

Create `apps/extension/wxt.config.ts`:
```ts
import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'BranchTrack Job Clipper',
    version: '0.1.0',
    permissions: ['activeTab', 'storage'],
    commands: {
      'capture-job': {
        suggested_key: { default: 'Alt+Shift+J' },
        description: 'Capture current job posting to BranchTrack',
      },
    },
    browser_specific_settings: {
      gecko: {
        id: 'branchtrack@personal.local',
        strict_min_version: '128.0',
      },
    },
  },
});
```

Create `apps/extension/vitest.config.ts`:
```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
  },
});
```

- [ ] **Step 2: Write failing tests for Firefox DOM extractors**

Create `apps/extension/src/__tests__/extractors.test.ts`:
```ts
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { extractPageSnapshot } from '../extractors';

describe('Firefox DOM extractors', () => {
  it('extracts LinkedIn job details from logged-in DOM', () => {
    const dom = new JSDOM(`
      <html>
        <head><title>Senior Frontend Engineer | Linear | LinkedIn</title></head>
        <body>
          <h1 class="job-details-jobs-unified-top-card__job-title">Senior Frontend Engineer</h1>
          <div class="job-details-jobs-unified-top-card__company-name"><a>Linear</a></div>
          <div class="jobs-description__content">Build fast issue tracking UI with React and TypeScript.</div>
        </body>
      </html>
    `);

    const snap = extractPageSnapshot(
      dom.window.document,
      'https://www.linkedin.com/jobs/view/4012345678/'
    );
    expect(snap.hints?.source).toBe('linkedin');
    expect(snap.hints?.companyName).toBe('Linear');
    expect(snap.hints?.roleTitle).toBe('Senior Frontend Engineer');
    expect(snap.rawText).toContain('Build fast issue tracking UI');
  });

  it('falls back to universal extractor on company career pages', () => {
    const dom = new JSDOM(`
      <html>
        <head>
          <title>Staff Engineer - Stripe</title>
          <meta property="og:site_name" content="Stripe" />
        </head>
        <body><main>Join Stripe core payments infrastructure team.</main></body>
      </html>
    `);

    const snap = extractPageSnapshot(dom.window.document, 'https://stripe.com/jobs/listing/staff/123');
    expect(snap.hints?.source).toBe('company_site');
    expect(snap.hints?.companyName).toBe('Stripe');
    expect(snap.rawText).toContain('core payments infrastructure');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm install; pnpm --filter @job-tracker/extension test`
Expected: FAIL because `../extractors` does not exist.

- [ ] **Step 4: Implement extractors, extension entrypoints, and cron workflow**

Create `apps/extension/src/extractors/types.ts`:
```ts
import type { CapturePayload } from '@job-tracker/core';

export type PageExtractor = (doc: Document, url: string) => CapturePayload | null;
```

Create `apps/extension/src/extractors/linkedin.ts`:
```ts
import type { PageExtractor } from './types';

export const extractLinkedIn: PageExtractor = (doc, url) => {
  if (!url.includes('linkedin.com/jobs')) return null;
  const roleTitle =
    doc.querySelector('.job-details-jobs-unified-top-card__job-title, h1')?.textContent?.trim() ??
    undefined;
  const companyName =
    doc
      .querySelector('.job-details-jobs-unified-top-card__company-name a, .jobs-unified-top-card__company-name')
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
```

Create `apps/extension/src/extractors/wellfound.ts`:
```ts
import type { PageExtractor } from './types';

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
```

Create `apps/extension/src/extractors/ats.ts`:
```ts
import type { PageExtractor } from './types';

export const extractAts: PageExtractor = (doc, url) => {
  if (!/(greenhouse\.io|lever\.co|ashbyhq\.com)/i.test(url)) return null;
  const roleTitle = doc.querySelector('h1, .app-title, .posting-headline h2')?.textContent?.trim();
  const companyName =
    doc.querySelector('meta[property="og:site_name"]')?.getAttribute('content')?.trim() ??
    doc.querySelector('.company-name')?.textContent?.trim() ??
    undefined;
  const desc = (doc.querySelector('#content, .posting-page, main')?.textContent ?? doc.body.textContent ?? '')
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
```

Create `apps/extension/src/extractors/universal.ts`:
```ts
import type { CapturePayload } from '@job-tracker/core';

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
```

Create `apps/extension/src/extractors/index.ts`:
```ts
import type { CapturePayload } from '@job-tracker/core';
import { extractAts } from './ats';
import { extractLinkedIn } from './linkedin';
import { extractUniversal } from './universal';
import { extractWellfound } from './wellfound';

export function extractPageSnapshot(doc: Document, url: string): CapturePayload {
  return (
    extractLinkedIn(doc, url) ??
    extractWellfound(doc, url) ??
    extractAts(doc, url) ??
    extractUniversal(doc, url)
  );
}
```

Create `apps/extension/entrypoints/content.ts`:
```ts
import { extractPageSnapshot } from '../src/extractors';

export default defineContentScript({
  matches: ['<all_urls>'],
  main() {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg?.type === 'EXTRACT_JOB_SNAPSHOT') {
        return Promise.resolve(extractPageSnapshot(document, window.location.href));
      }
    });
  },
});
```

Create `apps/extension/entrypoints/background.ts`:
```ts
export default defineBackground(() => {
  browser.commands.onCommand.addListener(async (command) => {
    if (command !== 'capture-job') return;
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    const snapshot = await browser.tabs.sendMessage(tab.id, { type: 'EXTRACT_JOB_SNAPSHOT' });
    const { apiBaseUrl, ingestApiKey } = await browser.storage.local.get([
      'apiBaseUrl',
      'ingestApiKey',
    ]);
    if (!apiBaseUrl || !ingestApiKey) return;
    await fetch(`${String(apiBaseUrl).replace(/\/$/, '')}/api/ingest/capture`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ingestApiKey}`,
      },
      body: JSON.stringify(snapshot),
    });
  });
});
```

Create `apps/extension/entrypoints/popup/index.html`:
```html
<!doctype html>
<html>
  <body style="width: 320px; font-family: system-ui; padding: 12px; background: #09090b; color: #f4f4f5;">
    <h3 style="margin: 0 0 8px">BranchTrack Clipper</h3>
    <button id="capture" style="width: 100%; padding: 8px; background: #10b981; border: 0; border-radius: 6px; font-weight: 600; cursor: pointer;">
      Log Current Job
    </button>
    <div id="status" style="margin-top: 10px; font-size: 12px; color: #a1a1aa;"></div>
    <a href="../options/index.html" target="_blank" style="display: inline-block; margin-top: 10px; font-size: 11px; color: #38bdf8;">Settings</a>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

Create `apps/extension/entrypoints/popup/main.ts`:
```ts
const btn = document.getElementById('capture') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLDivElement;

btn.addEventListener('click', async () => {
  statusEl.textContent = 'Capturing page...';
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    statusEl.textContent = 'No active tab.';
    return;
  }

  const { apiBaseUrl, ingestApiKey } = await browser.storage.local.get([
    'apiBaseUrl',
    'ingestApiKey',
  ]);
  if (!apiBaseUrl || !ingestApiKey) {
    statusEl.textContent = 'Configure API URL & Bearer key in Settings first.';
    return;
  }

  const snapshot = await browser.tabs.sendMessage(tab.id, { type: 'EXTRACT_JOB_SNAPSHOT' });
  const res = await fetch(`${String(apiBaseUrl).replace(/\/$/, '')}/api/ingest/capture`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ingestApiKey}`,
    },
    body: JSON.stringify(snapshot),
  });
  const data = await res.json();
  if (!res.ok) {
    statusEl.textContent = `Error: ${data.error ?? res.status}`;
    return;
  }

  const app = data.application;
  statusEl.textContent = app
    ? `${data.action}: ${app.companyName} — ${app.roleTitle} [${app.currentStatus}]`
    : `Result: ${data.action}`;
});
```

Create `apps/extension/entrypoints/options/index.html`:
```html
<!doctype html>
<html>
  <body style="font-family: system-ui; max-width: 480px; margin: 24px auto; background: #09090b; color: #f4f4f5;">
    <h2>BranchTrack Extension Settings</h2>
    <label style="display: block; margin-top: 12px; font-size: 13px;">API Base URL</label>
    <input id="apiBaseUrl" placeholder="https://your-app.vercel.app" style="width: 100%; padding: 8px; margin-top: 4px;" />
    <label style="display: block; margin-top: 12px; font-size: 13px;">Ingest Bearer Key</label>
    <input id="ingestApiKey" type="password" style="width: 100%; padding: 8px; margin-top: 4px;" />
    <button id="save" style="margin-top: 16px; padding: 8px 16px; background: #10b981; border: 0; border-radius: 6px; font-weight: 600;">Save</button>
    <div id="saved" style="margin-top: 8px; font-size: 12px; color: #10b981;"></div>
    <script type="module" src="./main.ts"></script>
  </body>
</html>
```

Create `apps/extension/entrypoints/options/main.ts`:
```ts
const urlInput = document.getElementById('apiBaseUrl') as HTMLInputElement;
const keyInput = document.getElementById('ingestApiKey') as HTMLInputElement;
const saveBtn = document.getElementById('save') as HTMLButtonElement;
const savedEl = document.getElementById('saved') as HTMLDivElement;

browser.storage.local.get(['apiBaseUrl', 'ingestApiKey']).then((stored) => {
  if (stored.apiBaseUrl) urlInput.value = String(stored.apiBaseUrl);
  if (stored.ingestApiKey) keyInput.value = String(stored.ingestApiKey);
});

saveBtn.addEventListener('click', async () => {
  await browser.storage.local.set({
    apiBaseUrl: urlInput.value.trim(),
    ingestApiKey: keyInput.value.trim(),
  });
  savedEl.textContent = 'Saved.';
});
```

Create `.github/workflows/gmail-sync.yml`:
```yaml
name: Gmail Incremental Sync
on:
  schedule:
    - cron: '*/20 * * * *'
  workflow_dispatch:

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Gmail Sync Endpoint
        run: |
          curl -fsS -X POST "${{ secrets.APP_BASE_URL }}/api/cron/gmail-sync" \
            -H "Authorization: Bearer ${{ secrets.CRON_SECRET }}"
```

- [ ] **Step 5: Run tests, Firefox build, and commit**

Run: `pnpm --filter @job-tracker/extension test; pnpm --filter @job-tracker/extension build:firefox`
Expected: PASS and outputs Firefox WebExtension bundle in `apps/extension/.output/firefox-mv3`.

```bash
git add apps/extension .github/workflows/gmail-sync.yml
git commit -m "feat(extension): add Firefox WebExtension clippers and Gmail sync workflow"
```

---

## Plan Self-Review

1. **Spec Coverage Check:**
   - Monorepo layout (`packages/core`, `apps/web`, `apps/extension`): Covered in Tasks 1, 5, 11.
   - Postgres Drizzle schema (all 5 tables + enums + indexes): Covered in Task 5.
   - Normalization, deduplication, non-regressing status machine: Covered in Tasks 1–2.
   - Gmail Inbox + Sent sync (`historyId` incremental, 60-day backfill, 48h fallback, deterministic pre-filter, `401 invalid_grant` handling, cron + manual routes): Covered in Tasks 3 & 8.
   - Firefox WebExtension (LinkedIn, Wellfound, ATS, universal fallback, `Alt+Shift+J`, Options & Popup): Covered in Task 11.
   - AI Capture Agent (`/api/ingest/agent` with SSRF guard, blocked URL fallback, and natural-language analytics Q&A): Covered in Tasks 5 & 9.
   - Branch Explorer (Tree Table + `@xyflow/react` Visual Graph + switchable hierarchy presets + Application Stage Branch Drawer + Monthly Charts + Source ROI + Review Queue): Covered in Tasks 4 & 10.
   - Security (Single-owner Google OAuth, AES-256-GCM encrypted refresh token, SHA-256 `timingSafeEqual` Bearer tokens, `CRON_SECRET`): Covered in Tasks 5, 6, 7, 8, 9.
2. **Placeholder Scan:** No "TBD", "TODO", or vague steps; every code file and test has full concrete code.
3. **Type Consistency:** `ApplicationRecord`, `BranchTreeNode`, `BranchDimension`, `ExtractedApplication`, `CapturePayload`, `AgentRequest`, and `IngestStore` match identically across `packages/core`, `apps/web`, and `apps/extension`.
