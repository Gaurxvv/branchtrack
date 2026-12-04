import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptSecret, encryptSecret, verifyBearerToken } from '../lib/crypto';
import { assertSafePublicUrl, fetchReadablePageText } from '../lib/ssrf';

const TEST_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('crypto utilities', () => {
  it('encrypts and decrypts secrets symmetrically with AES-256-GCM', () => {
    const token = '1//0gRefreshTokenExample_XYZ';
    const encrypted = encryptSecret(token, TEST_KEY);
    expect(encrypted).not.toContain(token);
    expect(decryptSecret(encrypted, TEST_KEY)).toBe(token);
  });

  it('rejects malformed payloads and invalid encryption keys', () => {
    expect(() => encryptSecret('secret', 'short-key')).toThrow();
    expect(() => decryptSecret('not-a-valid-payload', TEST_KEY)).toThrow();
  });

  it('verifies bearer tokens via constant-time hash comparison', () => {
    expect(verifyBearerToken('Bearer super-secret', 'super-secret')).toBe(true);
    expect(verifyBearerToken('Bearer wrong-secret', 'super-secret')).toBe(false);
    expect(verifyBearerToken(null, 'super-secret')).toBe(false);
    expect(verifyBearerToken('Bearer ', '')).toBe(false);
    expect(verifyBearerToken('Bearer super-secret', undefined)).toBe(false);
  });
});

describe('SSRF guard', () => {
  it('allows public HTTPS career URLs', () => {
    const url = assertSafePublicUrl('https://jobs.lever.co/linear/123');
    expect(url.hostname).toBe('jobs.lever.co');
  });

  it('blocks loopback, private IPv4, metadata IPs, and non-HTTP schemes', () => {
    expect(() => assertSafePublicUrl('http://127.0.0.1:8080/admin')).toThrow();
    expect(() => assertSafePublicUrl('http://localhost:3000')).toThrow();
    expect(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data/')).toThrow();
    expect(() => assertSafePublicUrl('http://10.0.0.5/internal')).toThrow();
    expect(() => assertSafePublicUrl('http://[::1]:8080/')).toThrow();
    expect(() => assertSafePublicUrl('http://metadata.internal/')).toThrow();
    expect(() => assertSafePublicUrl('file:///etc/passwd')).toThrow();
  });

  it('blocks redirects to private hosts in fetchReadablePageText', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 302,
      ok: false,
      headers: new Headers({ location: 'http://127.0.0.1:8080/secret' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchReadablePageText('https://example.com/job');
    expect(result).toEqual({
      ok: false,
      blocked: true,
      reason: 'Blocked non-public host: 127.0.0.1',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('extracts readable title and body text from public HTML pages', async () => {
    const longDescription =
      'We are hiring a Senior Fullstack Engineer to build reliable Postgres and Next.js systems for our product team.';
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers(),
      text: async () =>
        `<html><head><title>Senior Engineer - Acme</title></head><body><nav>Nav</nav><main>${longDescription}</main><script>alert(1)</script></body></html>`,
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchReadablePageText('https://jobs.example.com/acme/1');
    expect(result).toEqual({
      ok: true,
      title: 'Senior Engineer - Acme',
      text: longDescription,
    });
  });
});
