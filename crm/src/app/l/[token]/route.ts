import { getDb } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { resolveClick } from '@/server/email/clicks';
import { RateLimitedError } from '@/server/errors';
import { enforceRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-6-05: tracked email link. 302 to the URL stored on the message's frozen link map, 404 for
// anything else. HEAD requests (scanners) are recorded as non-human and still redirected.
async function handle(req: Request, params: Promise<{ token: string }>): Promise<Response> {
  const { token } = await params;
  const ip = clientIp(req);
  try {
    await enforceRateLimit(getDb(), RATE_LIMITS.publicToken, ip);
  } catch (e) {
    if (e instanceof RateLimitedError) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': String(e.retryAfterSeconds) }
      });
    }
    throw e;
  }
  const result = await resolveClick(getEnv().EMAIL_LINK_SECRET, token, {
    method: req.method,
    userAgent: req.headers.get('user-agent'),
    ip
  });
  if (!result) {
    return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: result.url,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer'
    }
  });
}

export function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, ctx.params);
}

export function HEAD(req: Request, ctx: { params: Promise<{ token: string }> }) {
  return handle(req, ctx.params);
}
