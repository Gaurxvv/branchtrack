import { afterEach, describe, expect, it, vi } from 'vitest';

const { capturedSignInRef, mockDbSelect, mockDbInsert, mockDbUpdate } = vi.hoisted(() => ({
  capturedSignInRef: {
    fn: null as
      | null
      | ((args: {
          user: { email?: string | null };
          account?: { refresh_token?: string | null } | null;
          profile?: { email_verified?: unknown; email?: string | null } | null;
        }) => Promise<boolean>),
  },
  mockDbSelect: vi.fn(),
  mockDbInsert: vi.fn(),
  mockDbUpdate: vi.fn(),
}));

vi.mock('next-auth', () => ({
  default: vi.fn((config: { callbacks?: { signIn?: typeof capturedSignInRef.fn } }) => {
    capturedSignInRef.fn = config.callbacks?.signIn ?? null;
    return {
      handlers: { GET: vi.fn(), POST: vi.fn() },
      auth: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
    };
  }),
}));

vi.mock('next-auth/providers/google', () => ({
  default: vi.fn((opts: unknown) => opts),
}));

vi.mock('@/db', () => ({
  db: {
    select: mockDbSelect,
    insert: mockDbInsert,
    update: mockDbUpdate,
  },
}));

import '../lib/auth';
import { canOwnerSignIn, isAllowedOwnerEmail } from '../lib/auth-guard';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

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

describe('canOwnerSignIn and NextAuth signIn callback', () => {
  it('requires both emailVerified === true and matching allowedEmail', () => {
    expect(
      canOwnerSignIn({
        email: 'Gaurav@gmail.com',
        emailVerified: true,
        allowedEmail: 'gaurav@gmail.com',
      })
    ).toBe(true);
    expect(
      canOwnerSignIn({
        email: 'gaurav@gmail.com',
        emailVerified: false,
        allowedEmail: 'gaurav@gmail.com',
      })
    ).toBe(false);
    expect(
      canOwnerSignIn({
        email: 'gaurav@gmail.com',
        emailVerified: undefined,
        allowedEmail: 'gaurav@gmail.com',
      })
    ).toBe(false);
    expect(
      canOwnerSignIn({
        email: 'gaurav@gmail.com',
        emailVerified: 'true',
        allowedEmail: 'gaurav@gmail.com',
      })
    ).toBe(false);
  });

  it('rejects unverified Google profiles in auth signIn callback', async () => {
    vi.stubEnv('ALLOWED_OWNER_EMAIL', 'gaurav@gmail.com');
    expect(capturedSignInRef.fn).toBeTypeOf('function');

    const ok = await capturedSignInRef.fn!({
      user: { email: 'gaurav@gmail.com' },
      profile: { email_verified: false },
    });
    expect(ok).toBe(false);
  });

  it('throws an explicit error when refresh_token is present and ENCRYPTION_KEY is unset', async () => {
    vi.stubEnv('ALLOWED_OWNER_EMAIL', 'gaurav@gmail.com');
    vi.stubEnv('ENCRYPTION_KEY', '');
    vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      capturedSignInRef.fn!({
        user: { email: 'gaurav@gmail.com' },
        account: { refresh_token: '1//0gRefreshToken' },
        profile: { email_verified: true },
      })
    ).rejects.toThrow('ENCRYPTION_KEY');
  });
});
