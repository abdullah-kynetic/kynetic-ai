import { isIP } from 'node:net';
import type { ResolvedHost } from './service';

// SPEC-7-05 section 5, host-based routing. A request whose Host is not the portal is a custom-host
// request. Only an `active` host of a live tenant resolves, and it serves only that tenant's public
// pages. Everything else on a custom host is the same bare 404, so nothing tells a stranger whether a
// name is known, pending or removed (SPEC-7-05-A2). No staff, admin, auth or API surface and no cookie
// exists on a custom host (A11).

/** Strips the port and a trailing dot, lowercased. */
export function hostOnly(hostHeader: string | null): string {
  const raw = (hostHeader ?? '').trim().toLowerCase();
  const noPort = raw.startsWith('[') ? raw.slice(0, raw.indexOf(']') + 1) : raw.split(':')[0]!;
  return noPort.replace(/\.$/, '');
}

/**
 * True for the portal's own host and for the names internal callers use (localhost, an address, a
 * single-label Docker service name such as `app`). Those never go through custom-host routing.
 */
export function isPortalHost(hostname: string, appBaseUrl: string): boolean {
  if (!hostname) return true;
  if (hostname === new URL(appBaseUrl).hostname.toLowerCase()) return true;
  const bare = hostname.replace(/^\[|\]$/g, '');
  return bare === 'localhost' || isIP(bare) !== 0 || !hostname.includes('.');
}

export type CustomHostDecision =
  | { kind: 'not_found' }
  | { kind: 'redirect'; location: string }
  | { kind: 'serve'; rewriteTo?: string; origin: string; tenantId: string };

const seg = (s: string) => s.replace(/[^a-z0-9-]/gi, '');

/** What to do with one request on a custom host, given what `resolveHost` said about the name. */
export function decideCustomHost(
  hostname: string,
  url: { pathname: string; search: string; searchParams: URLSearchParams },
  resolved: (ResolvedHost & { tenantSlug: string; redirectToCanonical: boolean }) | null
): CustomHostDecision {
  if (!resolved) return { kind: 'not_found' };
  const origin = `https://${hostname}`;
  if (
    resolved.redirectToCanonical &&
    !resolved.isCanonical &&
    resolved.canonicalHostname &&
    resolved.canonicalHostname !== hostname
  ) {
    return {
      kind: 'redirect',
      location: `https://${resolved.canonicalHostname}${url.pathname}${url.search}`
    };
  }
  const slug = seg(resolved.tenantSlug);
  const p = url.pathname;
  const serve = (rewriteTo?: string): CustomHostDecision => ({
    kind: 'serve',
    origin,
    tenantId: resolved.tenantId,
    ...(rewriteTo ? { rewriteTo } : {})
  });
  if (p === '/' || p === '') return serve(`/book/${slug}`);
  const own = (prefix: string) => p === `${prefix}/${slug}` || p.startsWith(`${prefix}/${slug}/`);
  if (own('/book') || own('/f') || own('/p')) return serve();
  // The booking flow's own API. Its slug parameter, when sent, must be this host's tenant.
  if (p === '/api/public/booking/slots') {
    const t = url.searchParams.get('t');
    return t === null || t === resolved.tenantSlug ? serve() : { kind: 'not_found' };
  }
  if (p === '/api/public/booking/book') return serve();
  return { kind: 'not_found' };
}

/** The one body every refused custom-host request gets. */
export const CUSTOM_HOST_NOT_FOUND_BODY = 'Not found';
