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
