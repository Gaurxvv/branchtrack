# Personal Job Application Tracker — Design Spec

**Date:** 2026-12-04  
**Status:** Approved for Spec Review  
**Scope:** Personal-first private web application (`apps/web`), Firefox WebExtension (`apps/extension`), and shared core domain package (`packages/core`).

---

## 1. Goals & Scope

### 1.1 Problem Statement
Job applications happen across multiple channels—LinkedIn, Wellfound, company career websites, and direct cold emails—making it hard to track total unique companies applied to per month, which roles convert best, and where each application stands over time.

### 1.2 Core Capabilities (v1)
1. **Unified Multi-Channel Capture:**
   - **Gmail Auto-Sync (Inbox + Sent):** Automatically logs direct outreach emails from Sent and detects confirmations, assessments, interview invites, and rejections from Inbox.
   - **Firefox WebExtension:** 1-click DOM capture directly from logged-in LinkedIn, Wellfound, ATS, and company career pages.
   - **AI Capture Agent (`/api/ingest/agent`):** Drop a job URL, paste a raw JD, or type a natural-language note in the web app (and reuse the same endpoint for future mobile/bot integrations) to auto-extract, deduplicate, and log applications or query your stats.
2. **Branch-Structured Analytics & Timeline:**
   - **Interactive Branch Explorer:** Toggle between a **Collapsible Branch Tree Table** and an **Interactive Visual Branch Graph**, with switchable grouping dimensions (`Month → Role Category → Company`, `Month → Source → Company`, `Company → Role Category → Month`).
   - **Per-Application Stage Branch:** Clicking any application opens its chronological event timeline (`Applied → Confirmation → Reply → Assessment → Interview → Offer/Rejected`).
   - **Monthly & Channel Metrics:** Track exact unique companies (`COUNT(DISTINCT company_id)`), monthly pace, and source conversion rates.

### 1.3 Explicitly Out of Scope for v1
- Multi-user SaaS onboarding, billing, or public Google OAuth app verification (locked to a single owner Google account).
- Public Mozilla Add-ons Store listing (packaged as an unlisted self-signed `.xpi` or loaded via `about:debugging` for personal use).
- Native Telegram/WhatsApp bots and MCP server wrappers (post-v1 adapters that will call `/api/ingest/agent` without schema changes).

---

## 2. System Architecture & Monorepo Layout

Single TypeScript monorepo using `pnpm` workspaces:

```text
job-tracker/
├── packages/
│   └── core/                  # Pure TypeScript domain logic (zero framework deps)
│       ├── schemas.ts         # Zod schemas & shared enums
│       ├── normalizer.ts      # Company & role normalization
│       ├── deduplicator.ts    # Match & merge rules + status state machine
│       ├── branch-tree.ts     # Hierarchical tree & rollup aggregator
│       ├── gmail-filter.ts    # Deterministic Inbox/Sent pre-filter rules
│       └── prompts.ts         # Structured LLM extraction schemas & prompts
├── apps/
│   ├── web/                   # Next.js (App Router) + Drizzle ORM + Postgres
│   │   ├── app/               # Dashboard, Branch Explorer, Review Queue, API routes
│   │   └── lib/               # Auth, crypto, Gmail client, LLM client, DB
│   └── extension/             # Firefox WebExtension (TypeScript + WXT)
│       ├── entrypoints/       # Popup UI, background script, content script
│       └── extractors/        # LinkedIn, Wellfound, Greenhouse/Lever/Ashby, fallback
└── docs/
    └── superpowers/specs/
```

---

## 3. Data Model (Postgres + Drizzle ORM)

### 3.1 Enums
- `role_category`: `frontend | fullstack | backend | ai_ml | mobile | devops | product | design | other`
- `application_source`: `linkedin | wellfound | email_outreach | company_site | referral | other`
- `application_status`: `applied | screening | assignment | interview | offer | rejected | ghosted | withdrawn`
- `event_type`: `applied | cold_email_sent | confirmation | reply | assessment | interview | offer | rejection | withdrawn | note`
- `ingest_channel`: `firefox_ext | gmail_inbox | gmail_sent | agent_paste | manual`
- `ingest_status`: `processed | needs_review | ignored | failed`

### 3.2 Tables

#### `owner_settings` (single-row configuration)
| Column | Type | Notes |
|---|---|---|
| `id` | `serial` PK | Singleton row (`id = 1`) |
| `owner_email` | `text` NOT NULL | Must match `ALLOWED_OWNER_EMAIL` |
| `encrypted_gmail_refresh_token` | `text` | AES-256-GCM encrypted OAuth refresh token |
| `gmail_history_id` | `text` | Last synced Gmail history cursor |
| `last_synced_at` | `timestamp` | Updated after each successful sync |
| `monthly_target_apps` | `integer` DEFAULT 30 | Optional pace target for KPI strip |

#### `companies`
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | |
| `name` | `text` NOT NULL | Display name (e.g., `"Linear"`) |
| `normalized_name` | `text` NOT NULL UNIQUE | Lowercase canonical key (e.g., `"linear"`) |
| `domain` | `text` | Optional primary domain (e.g., `"linear.app"`) |
| `website_url` | `text` | |
| `created_at` | `timestamp` NOT NULL | |
| `updated_at` | `timestamp` NOT NULL | |

#### `applications` (one row per company + role attempt)
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | |
| `company_id` | `uuid` FK → `companies.id` | Indexed for `COUNT(DISTINCT company_id)` |
| `role_title` | `text` NOT NULL | Exact title (e.g., `"Senior Frontend Engineer"`) |
| `normalized_role` | `text` NOT NULL | Normalized role string for fuzzy dedupe |
| `role_category` | `role_category` NOT NULL | Bucket for branch grouping |
| `source` | `application_source` NOT NULL | Originating channel |
| `applied_at` | `timestamp` NOT NULL | Timestamp of initial application |
| `applied_month` | `varchar(7)` NOT NULL | `YYYY-MM` derived in `USER_TIMEZONE` (default `UTC`), indexed |
| `current_status` | `application_status` NOT NULL | Current pipeline stage |
| `job_url` | `text` | Canonicalized job posting URL |
| `jd_raw` | `text` | Captured JD text |
| `jd_summary` | `jsonb` | `{ summary, skills[], location, workMode, compensation }` |
| `gmail_thread_id` | `text` | Linked Gmail thread ID if any (indexed) |
| `needs_review` | `boolean` DEFAULT false | True when extraction confidence < 0.75 |
| `confidence` | `real` DEFAULT 1.0 | `0.0` to `1.0` |
| `created_at` | `timestamp` NOT NULL | |
| `updated_at` | `timestamp` NOT NULL | |

#### `application_events` (stage history per application)
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | |
| `application_id` | `uuid` FK → `applications.id` (CASCADE) | Indexed |
| `event_type` | `event_type` NOT NULL | |
| `occurred_at` | `timestamp` NOT NULL | |
| `channel` | `ingest_channel` NOT NULL | |
| `external_ref` | `text` | Gmail `messageId`, URL, etc. |
| `summary` | `text` NOT NULL | Short human-readable summary |
| `metadata` | `jsonb` | Optional sender, subject, or notes |
| `created_at` | `timestamp` NOT NULL | |

#### `ingestion_logs` (idempotency & retry audit log)
| Column | Type | Notes |
|---|---|---|
| `id` | `uuid` PK | |
| `channel` | `ingest_channel` NOT NULL | |
| `external_id` | `text` NOT NULL | Unique together with `channel` |
| `status` | `ingest_status` NOT NULL | |
| `error_message` | `text` | Populated when `status = 'failed'` |
| `application_id` | `uuid` FK → `applications.id` (SET NULL) | |
| `raw_payload` | `jsonb` | Preserved for retry on failure |
| `created_at` | `timestamp` NOT NULL | |

---

## 4. Normalization, Deduplication & Status State Machine

### 4.1 Normalization (`packages/core/normalizer.ts`)
- **`normalizeCompanyName(name)`:** Lowercase, trim, replace `&` with `and`, strip punctuation, and remove trailing legal/org suffixes (`inc`, `incorporated`, `llc`, `ltd`, `limited`, `corp`, `corporation`, `co`, `gmbh`, `technologies`, `labs`, `hq`).
- **`normalizeRoleTitle(title)`:** Lowercase, trim, strip bracketed/parenthetical location or work-mode tags (e.g., `(Remote)`, `[US]`, `- Hybrid`), and collapse whitespace.
- **`canonicalizeJobUrl(url)`:** Strip tracking parameters (`utm_*`, `ref`, `trk`, `trackingId`) while preserving meaningful job IDs (`gh_jid`), and rewrite LinkedIn search/collection URLs containing `currentJobId=<id>` into canonical `https://www.linkedin.com/jobs/view/<id>/`.

### 4.2 Deduplication Matching Order (`packages/core/deduplicator.ts`)
When a new ingestion candidate arrives for `(companyName, roleTitle, jobUrl, gmailThreadId, occurredAt)`:
1. **Gmail Thread Match:** If `gmailThreadId` matches an existing `applications.gmail_thread_id`, merge into that application.
2. **Canonical URL Match:** If `jobUrl` matches an existing `applications.job_url`, merge into that application.
3. **Company + Role Window Match:** Resolve `company_id` via `normalized_name` (or matching email `domain`). Look for an application at `company_id` within `±30 days` of `occurredAt` where `normalizedRole` matches with token Jaccard similarity `>= 0.75` (or exact match when one source is a generic cold email like `"General Engineering"` and the other is `"Frontend Engineer"` within 3 days—flagged `needsReview = true`).
4. **No Match:** Create a new `companies` row (if needed) and a new `applications` row + initial `application_events` row.

### 4.3 Non-Regressing Status Transitions
Pipeline progression ranks:
`applied (1) < screening (2) < assignment (3) < interview (4) < offer (5)`

- An automated event advances `current_status` only if the new status has a strictly higher rank than the current rank. (Example: a delayed LinkedIn confirmation email arriving after you manually moved an application to `interview` appends a `confirmation` event without resetting `current_status` back to `applied`.)
- `rejected` and `withdrawn` are terminal events that update `current_status` unless the user explicitly overrides them manually in the UI.
- Manual status updates in the UI always take precedence and record a `note` or stage event.

---

## 5. Automated Ingestion Pipelines

### 5.1 Gmail Incremental Sync (Inbox + Sent)
- **Trigger:**
  - Automated `POST /api/cron/gmail-sync` (authenticated via `Authorization: Bearer <CRON_SECRET>`) called every 20 minutes by an external scheduler (e.g., GitHub Actions cron or Upstash QStash).
  - Manual **"Sync Gmail Now"** button in the UI (`POST /api/sync/gmail`).
- **First-Time Backfill:** On initial OAuth connection, syncs the last **60 days** of matching Inbox and Sent messages and saves the resulting `historyId`.
- **Incremental Polling:** Calls `users.history.list(startHistoryId)` for new message IDs (`messageAdded`). If Gmail returns `404` (expired `historyId`), falls back to a 48-hour `messages.list` scan and resets `historyId`.
- **Two-Stage Filtering (minimizes LLM usage):**
  1. **Deterministic Pre-Filter (`packages/core/gmail-filter.ts`):**
     - *Inbox candidates:* Sender domain matches known job boards/ATS (`linkedin.com`, `wellfound.com`, `angel.co`, `greenhouse.io`, `lever.co`, `ashbyhq.com`, `myworkdayjobs.com`, `smartrecruiters.com`, `workable.com`, `icims.com`) **OR** subject/snippet contains application/recruiting phrases (`thank you for applying`, `application received`, `interview`, `coding challenge`, `take-home`, `unfortunately`, `move forward`, `next steps`, `recruiter`).
     - *Sent candidates:* Message has a PDF/DOCX attachment (resume/CV) **OR** subject/body contains outreach phrases (`applying for`, `application for`, `interested in`, `role`, `resume`, `portfolio`, `hiring`). Excludes automated calendar replies.
  2. **LLM Extraction (`packages/core/prompts.ts`):**
     - Uses structured JSON output (configurable via `LLM_PROVIDER`: `gemini` default `gemini-2.5-flash` or `openai` `gpt-4o-mini`).
     - Extracts `{ isJobRelated, intent: 'new_application' | 'cold_outreach' | 'status_update' | 'noise', companyName, companyDomain, roleTitle, roleCategory, source, statusUpdate, summary, confidence }`.
     - If `isJobRelated === false` or `intent === 'noise'`, records `status = 'ignored'` in `ingestion_logs` and stops.
     - If `confidence < 0.75`, creates/updates with `needsReview = true`.

### 5.2 Firefox WebExtension (`apps/extension`)
- **Build Target:** TypeScript WebExtension built with WXT targeting Firefox (`manifest_version: 3` with background service worker / event page compatible with Firefox 128+). Distributed personally as an unsigned dev add-on via `about:debugging` or self-signed unlisted `.xpi`.
- **UX:** Toolbar popup + keyboard shortcut (`Alt+Shift+J`) + extension Options page storing `apiBaseUrl` and `ingestApiKey`.
- **DOM Extractors:**
  - `linkedin.ts`: Extracts job title, company name, canonical `/jobs/view/<id>` URL, location, and JD text from LinkedIn job detail panes.
  - `wellfound.ts`: Extracts startup name, role title, compensation/remote tags, canonical URL, and description.
  - `ats.ts`: Dedicated selectors for Greenhouse, Lever, and Ashby career pages.
  - `universal.ts`: Fallback using canonical `<link rel="canonical">`, `og:site_name`, `<title>`, user-selected text (if any), or `<main>`/`<article>` text truncated to 12,000 characters.
- **API Flow:** Sends `{ url, pageTitle, rawText, hints: { companyName, roleTitle, source } }` to `POST /api/ingest/capture`. Returns `{ action: 'created' | 'updated', application }` so the popup immediately displays the logged card with inline dropdowns to tweak `roleCategory` or `currentStatus` via `PATCH /api/applications/:id`.

### 5.3 AI Capture Agent (`/api/ingest/agent`)
- **In-App Interface:** Top-bar **"Quick Add / Ask Agent"** drawer accepting:
  - A pasted job description (full text)
  - A job URL
  - A natural-language log note (e.g., *"Cold emailed Sarah at Stripe for Staff Frontend yesterday"*)
  - An analytics question (e.g., *"How many companies did I apply to in November for AI roles?"*)
- **Processing Flow:**
  1. Intent router classifies input as `ingest` vs `query` (or explicit `mode` override).
  2. If `ingest` contains a URL without JD text: validates URL against an SSRF guard (blocks `localhost`, private IPv4/IPv6 ranges, non-HTTP(S) schemes) and fetches with a 10s timeout using `cheerio` text extraction.
  3. **Blocked URL Handling:** If fetch returns `401`/`403`/`429` or detects a login/CAPTCHA wall, returns `{ status: 'blocked_url', message: 'This site blocked automated fetching. Use the Firefox extension on the open tab or paste the JD text directly.' }` without creating a partial/broken application.
  4. Otherwise runs LLM extraction + normalization + deduplication and returns the created/updated application.
  5. If `query`, translates the question into safe parameterized queries against `packages/core` aggregators and returns the answer with matching company/role counts.

---

## 6. Branch Structure & Analytics UI (`apps/web`)

### 6.1 KPI Strip
Always reflects active filters (date range, source, status):
- **Unique Companies** (`COUNT(DISTINCT company_id)`)
- **Total Applications**
- **This Month's Pace** (`currentMonthApps / monthlyTargetApps`, plus unique companies this month)
- **Response Rate** (`(screening + assignment + interview + offer) / totalApplications`)
- **Active Pipeline** (count not in `rejected | ghosted | withdrawn`)

### 6.2 Branch Explorer (Core View)
- **Switchable Hierarchy Builder:** Users reorder branch levels with preset pills or custom order:
  - `Month → Role Category → Company → Application` *(default)*
  - `Month → Source → Company → Application`
  - `Company → Role Category → Month → Application`
- **Two Synchronized View Modes:**
  1. **Collapsible Branch Tree Table:** Fast, keyboard-navigable hierarchy showing at every internal node: `totalApps`, `uniqueCompanies`, `responseCount`, and a mini proportional status bar.
  2. **Visual Branch Graph (`@xyflow/react`):** Interactive node-link tree rendered with deterministic Dagre/tree layout; clicking a `Month` node expands its `Role Category` branches, clicking a `Role Category` expands `Company` leaves color-coded by `current_status`.
- **Application Stage Branch Drawer:** Clicking any leaf application opens a slide-over drawer displaying:
  - Chronological **Stage Branch Timeline** from `application_events` (showing channel badges: Firefox / Gmail Inbox / Gmail Sent / Agent / Manual)
  - Extracted JD summary (`skills`, `location`, `compensation`, `summary`) + original `job_url`
  - Quick controls to change `current_status`, edit `role_category`, or add a manual interview/follow-up note.

### 6.3 Monthly Trends & Channel ROI
- **Monthly Stacked Bar Chart (Recharts):** X-axis = `appliedMonth`; toggle metric between `Total Applications` and `Unique Companies`; stack by `role_category`, `source`, or `current_status`.
- **Source ROI Table:** Per-source (`linkedin`, `wellfound`, `email_outreach`, `company_site`, `referral`) breakdown of applications, response rate, interview rate, and offer count.
- **Needs-Review Queue:** Accessible from a header badge (`Needs Review (N)`), allowing 1-click **Confirm**, **Merge into Existing Application**, or **Dismiss (Ignore)**.

---

## 7. Security, Deployment & Error Handling

### 7.1 Authentication & Secrets
- **Web Dashboard Auth:** Google OAuth (Auth.js v5) restricted in the `signIn` callback to `profile.email === process.env.ALLOWED_OWNER_EMAIL`. Requests `https://www.googleapis.com/auth/gmail.readonly` with `access_type=offline`.
- **Token Encryption:** Gmail OAuth refresh token is encrypted using AES-256-GCM (`ENCRYPTION_KEY`, 32-byte hex) before persistence in `owner_settings`.
- **API Bearer Auth:** `/api/ingest/capture` requires `Authorization: Bearer <token>` validated against `SHA-256(INGEST_API_KEY)` using constant-time comparison (`crypto.timingSafeEqual`). `/api/ingest/agent` accepts either a valid owner browser session (from the in-app drawer) or the same `Authorization: Bearer <token>` (for external tools).
- **Cron Auth:** `/api/cron/gmail-sync` validates `Authorization: Bearer <CRON_SECRET>`.

### 7.2 Reliability & Failure Modes
- **Idempotent Ingestion:** `ingestion_logs` enforces `UNIQUE(channel, external_id)`. Duplicate Gmail webhook/poll runs or double-clicks from Firefox return the existing result cleanly.
- **LLM / Network Outage:** Failed extractions write `status = 'failed'` and `raw_payload` to `ingestion_logs` and surface a retry button in Settings instead of dropping records.
- **Gmail Quota / Token Revocation:** If Gmail API returns `401 invalid_grant`, sync halts cleanly and shows a **"Reconnect Gmail"** banner in the dashboard.

### 7.3 Deployment Footprint
- **Web & API:** Vercel (or single Node container on Railway/Fly.io).
- **Database:** Neon or Supabase Postgres.
- **Scheduler:** GitHub Actions scheduled workflow (every 20 minutes) calling `POST /api/cron/gmail-sync` with `CRON_SECRET`.

---

## 8. Testing Strategy

1. **Pure Domain Tests (`packages/core` via Vitest):**
   - Company/role normalization edge cases (`"Stripe, Inc."`, `"Vercel HQ"`, `"Frontend Eng (Remote)"`).
   - Deduplication matrix: thread match, canonical URL match, 30-day fuzzy role match, and distinct roles at the same company in different months (must *not* merge).
   - Status state machine: ensuring late `confirmation` emails never overwrite `interview` or `offer`.
   - Gmail Inbox & Sent deterministic pre-filter positive and negative fixtures.
   - Branch tree aggregator: verifying `uniqueCompanies` counts across multi-role applications at the same company.
2. **API Integration Tests (`apps/web` via Vitest):**
   - End-to-end tests against a test Postgres schema with mocked Gmail REST payloads and deterministic LLM JSON fixtures covering `/api/ingest/capture`, `/api/ingest/agent`, and `/api/cron/gmail-sync`.
   - Auth boundary tests: rejecting non-owner Google logins, invalid Bearer tokens, and SSRF URLs (`http://127.0.0.1`, `http://169.254.169.254`).
3. **Extension Extractor Tests (`apps/extension` via Vitest + jsdom):**
   - Running `linkedin.ts`, `wellfound.ts`, `ats.ts`, and `universal.ts` against saved anonymized HTML page fixtures.
