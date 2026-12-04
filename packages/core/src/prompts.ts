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
