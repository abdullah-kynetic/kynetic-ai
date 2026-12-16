import { timingSafeEqual } from 'node:crypto';
import { getEnv } from '@/server/env';
import { hostAllowed, isInternalAddress, normalizeHostname } from '@/server/hosts';

export const dynamic = 'force-dynamic';

// SPEC-2-10. Caddy on-demand TLS "ask": 200 with an empty body means a certificate may be requested for
// ?domain=, 404 means no. The shared secret is compared in constant time. Nothing from the request is echoed.
const empty = (status: number) =>
  new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

function secretOk(given: string | null, expected: string | undefined): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  const env = getEnv();
  const url = new URL(request.url);
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0];
  if (forwarded && !isInternalAddress(forwarded)) return empty(401);
  if (!secretOk(url.searchParams.get('secret'), env.HOST_ASK_SECRET)) return empty(401);
  const domain = url.searchParams.get('domain');
  if (!domain || !normalizeHostname(domain).ok) {
    // a reserved or invalid name is "no", a missing name is a bad request
    return empty(domain ? 404 : 400);
  }
  if (!env.CUSTOM_DOMAINS_ENABLED) return empty(404);
  return empty((await hostAllowed(domain)) ? 200 : 404);
}
