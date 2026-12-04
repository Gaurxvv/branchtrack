import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptSecret, encryptSecret, verifyBearerToken } from '../lib/crypto';
import { assertSafePublicUrl, fetchReadablePageText } from '../lib/ssrf';
import { config as middlewareConfig, middleware } from '../middleware';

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
    expect(() => assertSafePublicUrl('http://[::]/')).toThrow();
    expect(() => assertSafePublicUrl('http://[::ffff:127.0.0.1]/')).toThrow();
    expect(() => assertSafePublicUrl('http://[fd00::1]/')).toThrow();
    expect(() => assertSafePublicUrl('http://[fc12::1]/')).toThrow();
    expect(() => assertSafePublicUrl('http://[fe90::1]/')).toThrow();
    expect(() => assertSafePublicUrl('http://metadata.internal/')).toThrow();
    expect(() => assertSafePublicUrl('file:///etc/passwd')).toThrow();
  });

  it('cancels response bodies on 3xx redirects and non-OK responses', async () => {
    const redirectCancel = vi.fn().mockResolvedValue(undefined);
    const forbiddenCancel = vi.fn().mockResolvedValue(undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'https://jobs.example.com/final' }),
        body: { cancel: redirectCancel },
      })
      .mockResolvedValueOnce({
        status: 403,
        ok: false,
        headers: new Headers(),
        body: { cancel: forbiddenCancel },
      });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchReadablePageText('https://example.com/job');
    expect(result).toEqual({
      ok: false,
      blocked: true,
      reason: 'Site returned HTTP 403 (login wall or bot protection)',
    });
    expect(redirectCancel).toHaveBeenCalledTimes(1);
    expect(forbiddenCancel).toHaveBeenCalledTimes(1);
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

describe('CORS middleware', () => {
  it('matches capture and applications API routes', () => {
    expect(middlewareConfig.matcher).toEqual(['/api/ingest/capture', '/api/applications/:path*']);
  });

  it('handles OPTIONS preflight and reflects moz-extension:// origins only', () => {
    const allowedPreflight = middleware(
      new NextRequest('http://localhost:3000/api/ingest/capture', {
        method: 'OPTIONS',
        headers: { origin: 'moz-extension://12345678-1234-1234-1234-123456789abc' },
      })
    );
    expect(allowedPreflight.status).toBe(204);
    expect(allowedPreflight.headers.get('Access-Control-Allow-Origin')).toBe(
      'moz-extension://12345678-1234-1234-1234-123456789abc'
    );
    expect(allowedPreflight.headers.get('Access-Control-Allow-Methods')).toBe(
      'GET, POST, PATCH, DELETE, OPTIONS'
    );
    expect(allowedPreflight.headers.get('Access-Control-Allow-Headers')).toBe(
      'Content-Type, Authorization'
    );

    const allowedPatch = middleware(
      new NextRequest('http://localhost:3000/api/applications/123', {
        method: 'PATCH',
        headers: { origin: 'moz-extension://abcdef-123' },
      })
    );
    expect(allowedPatch.headers.get('Access-Control-Allow-Origin')).toBe(
      'moz-extension://abcdef-123'
    );

    const blockedOrigin = middleware(
      new NextRequest('http://localhost:3000/api/ingest/capture', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example.com' },
      })
    );
    expect(blockedOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});
