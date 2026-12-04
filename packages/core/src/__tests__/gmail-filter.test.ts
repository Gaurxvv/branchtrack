import { describe, expect, it } from 'vitest';
import {
  EMAIL_EXTRACTION_SYSTEM_PROMPT,
  JD_EXTRACTION_SYSTEM_PROMPT,
  buildEmailPromptInput,
  buildJdPromptInput,
  shouldInspectInboxEmail,
  shouldInspectSentEmail,
} from '../index';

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

    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['founder@startup.io'],
        subject: 'Applying for Founding Engineer',
        snippet: 'Here is my portfolio.',
        hasResumeAttachment: false,
      })
    ).toBe(true);
  });

  it('accepts Sent cold DMs where the role only appears in the body', () => {
    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['founder@startup.io'],
        subject: 'Quick question',
        snippet: 'Hi, I came across your company.',
        body: 'Hi, I came across your company and wanted to ask about the Backend Engineer opening.',
        hasResumeAttachment: false,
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

    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['colleague@company.com'],
        subject: '  Tentative: Interview sync',
        snippet: 'Works for me',
        hasResumeAttachment: true,
      })
    ).toBe(false);

    expect(
      shouldInspectSentEmail({
        from: 'me@gmail.com',
        to: ['friend@gmail.com'],
        subject: 'Weekend plans',
        snippet: 'Let us catch up on Saturday.',
        hasResumeAttachment: false,
      })
    ).toBe(false);
  });
});

describe('prompts', () => {
  it('exposes system prompts and formats email/JD prompt inputs with truncation', () => {
    expect(EMAIL_EXTRACTION_SYSTEM_PROMPT).toContain('"isJobRelated": boolean');
    expect(JD_EXTRACTION_SYSTEM_PROMPT).toContain('"jdSummary"');

    const longBody = 'a'.repeat(6500);
    const emailInput = buildEmailPromptInput(
      'sent',
      'Frontend role',
      'me@gmail.com',
      'cto@startup.io',
      longBody
    );
    expect(emailInput).toContain('Direction: sent\nFrom: me@gmail.com\nTo: cto@startup.io\nSubject: Frontend role\nBody:\n');
    expect(emailInput.endsWith('a'.repeat(6000))).toBe(true);
    expect(emailInput.length).toBeLessThan(6200);

    const longJd = 'b'.repeat(12500);
    const jdInput = buildJdPromptInput(null, null, longJd);
    expect(jdInput.startsWith('URL: none\nPage Title: none\nContent:\n')).toBe(true);
    expect(jdInput.endsWith('b'.repeat(12000))).toBe(true);
    expect(jdInput.length).toBeLessThan(12100);
  });
});
