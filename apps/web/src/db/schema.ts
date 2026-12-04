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
