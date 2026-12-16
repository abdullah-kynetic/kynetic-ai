import { getDb } from '@/server/db/client';
import { getEnv } from '@/server/env';
import { recordUnsubscribe } from '@/server/email';
import { RateLimitedError } from '@/server/errors';
import { enforceRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';

// SPEC-6-04. Public, signed token. POST only: a GET must never unsubscribe (mail scanners prefetch links).
// Mail clients send the RFC 8058 one-click form (`List-Unsubscribe=One-Click`) with the token in the query.
// The confirmation page posts the same endpoint with `confirm=1` and gets a redirect to the done page.
export async function POST(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get('t') ?? '';
  try {
    const db = getDb();
    await enforceRateLimit(db, RATE_LIMITS.publicToken, clientIp(req));
    await enforceRateLimit(db, RATE_LIMITS.publicToken, `unsub:${token}`);
    const form = await req.formData().catch(() => null);
    const result = await recordUnsubscribe(getEnv().EMAIL_UNSUB_SECRET, token, {
      source: form?.get('confirm') === '1' ? 'unsubscribe_link' : 'one_click'
    });
    if (!result) return new Response(null, { status: 400 });
    if (form?.get('confirm') === '1') {
      return new Response(null, {
        status: 303,
        headers: { Location: `/u/${encodeURIComponent(token)}/done` }
      });
    }
    return new Response(null, { status: 200 });
  } catch (e) {
    if (e instanceof RateLimitedError) {
      return new Response(null, {
        status: 429,
        headers: { 'Retry-After': String(e.retryAfterSeconds) }
      });
    }
    throw e;
  }
}
