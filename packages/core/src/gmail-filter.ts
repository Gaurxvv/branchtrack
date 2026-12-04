export interface EmailEnvelope {
  from: string;
  to: string[];
  subject: string;
  snippet: string;
  body?: string;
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
  'applications for',
  'interested in',
  'reaching out',
  'cold email',
  'resume',
  'curriculum vitae',
  'portfolio',
  'hiring',
  'open role',
  'open position',
  'job opening',
  'job opportunity',
  'engineer role',
  'developer role',
  'internship',
  'referral',
  'frontend',
  'front-end',
  'backend',
  'back-end',
  'full stack',
  'fullstack',
  'software engineer',
  'product manager',
  'product design',
  'data engineer',
  'data scientist',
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
  // Cold DMs often have a vague subject, so scan the opening of the body too.
  const haystack = `${email.subject}\n${email.snippet}\n${(email.body ?? '').slice(0, 2000)}`
    .toLowerCase();
  return SENT_KEYWORDS.some((kw) => haystack.includes(kw));
}
