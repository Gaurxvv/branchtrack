import { describe, expect, it } from 'vitest';
import { STATUS_RANK, findMatchingApplication, resolveNextStatus } from '../deduplicator';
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

describe('STATUS_RANK', () => {
  it('orders active progression states monotonically and assigns 0 to terminal/non-progression states', () => {
    expect(STATUS_RANK.applied).toBe(1);
    expect(STATUS_RANK.screening).toBe(2);
    expect(STATUS_RANK.assignment).toBe(3);
    expect(STATUS_RANK.interview).toBe(4);
    expect(STATUS_RANK.offer).toBe(5);
    expect(STATUS_RANK.rejected).toBe(0);
    expect(STATUS_RANK.ghosted).toBe(0);
    expect(STATUS_RANK.withdrawn).toBe(0);
  });
});

describe('resolveNextStatus', () => {
  it('advances forward but never regresses on automated events', () => {
    expect(resolveNextStatus('applied', 'screening')).toBe('screening');
    expect(resolveNextStatus('interview', 'applied')).toBe('interview');
    expect(resolveNextStatus('offer', 'screening')).toBe('offer');
    expect(resolveNextStatus('applied', null)).toBe('applied');
    expect(resolveNextStatus('applied', 'ghosted')).toBe('applied');
  });

  it('applies terminal statuses unless manually overridden', () => {
    expect(resolveNextStatus('interview', 'rejected')).toBe('rejected');
    expect(resolveNextStatus('interview', 'withdrawn')).toBe('withdrawn');
    expect(resolveNextStatus('rejected', 'applied')).toBe('rejected');
    expect(resolveNextStatus('withdrawn', 'offer')).toBe('withdrawn');
    expect(resolveNextStatus('rejected', 'interview', true)).toBe('interview');
    expect(resolveNextStatus('applied', 'ghosted', true)).toBe('ghosted');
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

  it('matches by canonicalized jobUrl', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Unknown',
        roleTitle: 'Unknown Role',
        jobUrl: 'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=12345&trk=abc',
        occurredAt: new Date('2026-12-10T10:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match?.id).toBe('app-1');
    expect(res.reason).toBe('job_url');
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
    expect(res.needsReview).toBe(false);
  });

  it('matches by companyDomain and fuzzy role within 30 days', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear App',
        companyDomain: 'LINEAR.APP',
        roleTitle: 'Senior Frontend Engineer II',
        occurredAt: new Date('2026-12-15T10:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match?.id).toBe('app-1');
    expect(res.reason).toBe('company_role_window');
    expect(res.needsReview).toBe(false);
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
    expect(res.reason).toBe('none');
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

  it('does not match generic outreach outside the 3-day window', () => {
    const res = findMatchingApplication(
      {
        companyName: 'Linear',
        roleTitle: 'General Engineering',
        occurredAt: new Date('2026-12-06T12:00:00Z'),
      },
      [baseRecord]
    );
    expect(res.match).toBeNull();
    expect(res.reason).toBe('none');
    expect(res.needsReview).toBe(false);
  });

  it('prefers an older exact role match over a newer generic outreach record at the same company', () => {
    const newerGeneric: ApplicationRecord = {
      ...baseRecord,
      id: 'app-generic-newer',
      roleTitle: 'Cold Outreach',
      normalizedRole: 'cold outreach',
      source: 'email_outreach',
      appliedAt: new Date('2026-12-03T10:00:00Z'),
    };
    const olderExact: ApplicationRecord = {
      ...baseRecord,
      id: 'app-exact-older',
      roleTitle: 'Senior Frontend Engineer',
      normalizedRole: 'senior frontend engineer',
      appliedAt: new Date('2026-11-25T10:00:00Z'),
    };

    const res = findMatchingApplication(
      {
        companyName: 'Linear',
        roleTitle: 'Senior Frontend Engineer',
        occurredAt: new Date('2026-12-04T10:00:00Z'),
      },
      [newerGeneric, olderExact]
    );

    expect(res.match?.id).toBe('app-exact-older');
    expect(res.reason).toBe('company_role_window');
    expect(res.needsReview).toBe(false);
  });
});
