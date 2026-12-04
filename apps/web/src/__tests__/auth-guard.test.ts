import { describe, expect, it } from 'vitest';
import { isAllowedOwnerEmail } from '../lib/auth-guard';

describe('isAllowedOwnerEmail', () => {
  it('allows only exact case-insensitive match with ALLOWED_OWNER_EMAIL', () => {
    expect(isAllowedOwnerEmail('Gaurav@gmail.com', 'gaurav@gmail.com')).toBe(true);
    expect(isAllowedOwnerEmail('stranger@gmail.com', 'gaurav@gmail.com')).toBe(false);
    expect(isAllowedOwnerEmail(null, 'gaurav@gmail.com')).toBe(false);
    expect(isAllowedOwnerEmail('gaurav@gmail.com', undefined)).toBe(false);
  });

  it('rejects empty or whitespace-only emails and trims surrounding whitespace', () => {
    expect(isAllowedOwnerEmail('  Gaurav@gmail.com  ', ' gaurav@gmail.com ')).toBe(true);
    expect(isAllowedOwnerEmail('', 'gaurav@gmail.com')).toBe(false);
    expect(isAllowedOwnerEmail('   ', '   ')).toBe(false);
    expect(isAllowedOwnerEmail(undefined, 'gaurav@gmail.com')).toBe(false);
  });
});
