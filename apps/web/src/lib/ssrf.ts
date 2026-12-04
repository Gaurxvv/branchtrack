import * as cheerio from 'cheerio';

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::\]?$/,
  /^\[?::1\]?$/,
  /^\[?::ffff:/i,
  /^\[?fe[89ab][0-9a-f]:/i,
  /^\[?f[cd][0-9a-f]{2}:/i,
  /\.local$/i,
  /\.internal$/i,
];

async function cancelBodySafely(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // Ignore stream cancellation errors when body is already closed or mocked.
  }
}

const MAX_REDIRECTS = 5;

/**
 * Validates that `rawUrl` uses HTTP/HTTPS and does not target loopback,
 * link-local, metadata, or private network hosts.
 */
export function assertSafePublicUrl(rawUrl: string): URL {
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS URLs are permitted');
  }
  const host = url.hostname.toLowerCase();
  if (PRIVATE_HOST_PATTERNS.some((re) => re.test(host))) {
    throw new Error(`Blocked non-public host: ${host}`);
  }
  return url;
}

/**
 * Fetches a public web page with SSRF validation (including redirects) and
 * extracts readable text and page title via cheerio.
 */
export async function fetchReadablePageText(
  rawUrl: string
): Promise<{ ok: true; text: string; title: string } | { ok: false; blocked: boolean; reason: string }> {
  let target: URL;
  try {
    target = assertSafePublicUrl(rawUrl);
  } catch (err) {
    return {
      ok: false,
      blocked: true,
      reason: err instanceof Error ? err.message : 'Invalid URL',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    let currentUrl = target;
    let res: Response | undefined;

    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      res = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; PersonalJobTracker/1.0)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers?.get?.('location');
        await cancelBodySafely(res);
        if (redirects === MAX_REDIRECTS) {
          return { ok: false, blocked: false, reason: 'Too many redirects' };
        }
        if (!location) {
          return { ok: false, blocked: false, reason: `HTTP ${res.status} without Location` };
        }
        try {
          currentUrl = assertSafePublicUrl(new URL(location, currentUrl).toString());
        } catch (err) {
          return {
            ok: false,
            blocked: true,
            reason: err instanceof Error ? err.message : 'Blocked redirect URL',
          };
        }
        continue;
      }
      break;
    }

    if (!res) {
      return { ok: false, blocked: false, reason: 'Fetch failed' };
    }

    if (res.status === 401 || res.status === 403 || res.status === 429) {
      await cancelBodySafely(res);
      return {
        ok: false,
        blocked: true,
        reason: `Site returned HTTP ${res.status} (login wall or bot protection)`,
      };
    }
    if (!res.ok) {
      await cancelBodySafely(res);
      return { ok: false, blocked: false, reason: `HTTP ${res.status}` };
    }

    const html = await res.text();
    const $ = cheerio.load(html);
    $('script, style, nav, footer, noscript').remove();
    const title = $('title').text().trim();
    const text = ($('main').text() || $('article').text() || $('body').text())
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 12_000);

    if (text.length < 100 || /sign in to view|captcha|enable javascript/i.test(text.slice(0, 500))) {
      return {
        ok: false,
        blocked: true,
        reason: 'Page appears to require login or JavaScript rendering',
      };
    }

    return { ok: true, text, title };
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      reason: err instanceof Error ? err.message : 'Fetch failed',
    };
  } finally {
    clearTimeout(timer);
  }
}
