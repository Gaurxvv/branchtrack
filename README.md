# BranchTrack

Personal job-application tracker for one owner. It pulls sent outreach from Gmail, captures job posts from a Firefox extension, and shows everything in a small Next.js dashboard.

## What it does

- **Gmail sync (sent-only):** scans `in:sent` mail for new applications/cold outreach and logs them. Inbox/status updates are not auto-ingested; status stays manual in the dashboard.
- **Firefox extension:** captures the current job page (LinkedIn, Wellfound, company/ATS pages) and posts it to the web app.
- **Manual/agent ingest:** paste a job URL or note into the dashboard agent drawer (`/api/ingest/agent`).
- **Dashboard:** sortable applications table, KPI strip, source effectiveness, review queue, and application detail drawer.

## Monorepo layout

```text
apps/
  web/        Next.js app (dashboard + API + Drizzle/Postgres)
  extension/  Firefox WebExtension (WXT)
packages/
  core/       Shared domain logic (schemas, normalization, dedupe, Gmail filter)
docs/
  superpowers/  Design/spec notes
```

## Requirements

- Node.js 20+
- pnpm 10+
- PostgreSQL database
- Google OAuth credentials (Gmail readonly scope used for sync)
- Gemini/OpenAI-compatible LLM key for extraction

## Setup

1. Install dependencies:

```bash
pnpm install
```

2. Create env file:

```bash
cp .env.example apps/web/.env.local
```

Fill the values in `apps/web/.env.local` (or root `.env` for scripts that load it):

- `DATABASE_URL` - Postgres connection string
- `ALLOWED_OWNER_EMAIL` - only this Google account can sign in/use the app
- `AUTH_SECRET` / `NEXTAUTH_*` as required by your NextAuth setup
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`
- `ENCRYPTION_KEY` - 32-byte key material for stored Gmail tokens
- `INGEST_API_KEY` - bearer key used by extension/agent ingest
- `CRON_SECRET` - protects cron/sync endpoints
- `LLM_PROVIDER` / `LLM_API_KEY` / `LLM_MODEL` (optional, defaults to `gemini` / `gemini-2.5-flash`)

3. Push the schema:

```bash
pnpm --filter @job-tracker/web db:push
```

4. Run the web app:

```bash
pnpm --filter @job-tracker/web dev
```

## Firefox extension

The extension reads its API base URL and ingest key from extension settings.

```bash
pnpm --filter @job-tracker/extension dev:firefox
pnpm --filter @job-tracker/extension build:firefox
```

Load the built extension from `apps/extension/.output/firefox-mv3` (or use WXT dev). In extension Settings, set:

- API Base URL (e.g. `http://localhost:3000`)
- Ingest Bearer Key (`INGEST_API_KEY`)

## Useful commands

```bash
pnpm test
pnpm typecheck
pnpm --filter @job-tracker/web test
pnpm --filter @job-tracker/web typecheck
pnpm --filter @job-tracker/extension build:firefox
```

Maintenance scripts (load env, run with `tsx` from `apps/web`):

```bash
npx tsx scripts/verify-db.ts
npx tsx scripts/sync-gmail-window.ts "in:sent newer_than:30d -in:drafts"
npx tsx scripts/reset-db.ts
```

## Notes

- Gmail sync is intentionally conservative: only clear `new_application` / `cold_outreach` records are created; ambiguous/non-job mail is ignored or queued for review.
- Application status changes are manual.
- This is a personal single-owner app, not a multi-tenant SaaS.
