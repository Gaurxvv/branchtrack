import { NextResponse, type NextRequest } from 'next/server';

const ALLOWED_METHODS = 'GET, POST, PATCH, DELETE, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization';

function isAllowedExtensionOrigin(origin: string | null): origin is string {
  return Boolean(origin && /^moz-extension:\/\/[a-z0-9._-]+$/i.test(origin));
}

function applyCorsHeaders(headers: Headers, origin: string | null): void {
  headers.set('Access-Control-Allow-Methods', ALLOWED_METHODS);
  headers.set('Access-Control-Allow-Headers', ALLOWED_HEADERS);
  headers.set('Vary', 'Origin');
  if (isAllowedExtensionOrigin(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
  }
}

/**
 * Handles CORS preflight and attaches `moz-extension://*` CORS headers for
 * extension capture and application mutation routes.
 */
export function middleware(req: NextRequest) {
  const origin = req.headers.get('origin');

  if (req.method === 'OPTIONS') {
    const headers = new Headers();
    applyCorsHeaders(headers, origin);
    return new NextResponse(null, { status: 204, headers });
  }

  const res = NextResponse.next();
  if (isAllowedExtensionOrigin(origin)) {
    applyCorsHeaders(res.headers, origin);
  }
  return res;
}

export const config = {
  matcher: ['/api/ingest/capture', '/api/applications/:path*'],
};
