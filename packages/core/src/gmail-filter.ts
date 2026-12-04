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
