import { randomBytes, timingSafeEqual } from 'node:crypto';
import { DEMO_TTL_DAYS } from './constants';

// Share links: /demo/<slug>-<token>. The token is 32 random hex characters, so the last 32 characters
// of the path part are the token and everything before the final dash is the slug.

export function newShareToken(): string {
  return randomBytes(16).toString('hex');
}

export function shareKey(slug: string, token: string): string {
  return `${slug}-${token}`;
}

export function parseShareKey(key: string): { slug: string; token: string } | null {
  const m = /^([a-z0-9-]{3,60})-([a-f0-9]{32})$/.exec(key);
  return m ? { slug: m[1], token: m[2] } : null;
}

export function tokensMatch(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function defaultExpiry(from: Date = new Date(), days = DEMO_TTL_DAYS): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}

export type LinkState = 'live' | 'expired' | 'revoked';

export function linkState(
  d: { expiresAt: string | Date; revokedAt: string | Date | null },
  now: Date = new Date()
): LinkState {
  if (d.revokedAt) return 'revoked';
  return new Date(d.expiresAt).getTime() <= now.getTime() ? 'expired' : 'live';
}

export type Device = 'desktop' | 'mobile' | 'tablet' | 'unknown';

/** Rough device type from the user agent. Nothing else about the visitor is kept. */
export function deviceFromUserAgent(ua: string | null | undefined): Device {
  if (!ua) return 'unknown';
  if (/ipad|tablet|kindle|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua)))
    return 'tablet';
  if (/iphone|ipod|android.*mobile|windows phone|mobile/i.test(ua)) return 'mobile';
  if (/mozilla|chrome|safari|firefox|edg/i.test(ua)) return 'desktop';
  return 'unknown';
}

const BOT =
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|curl|wget|headless|lighthouse|python-requests/i;
export const isBot = (ua: string | null | undefined) => !ua || BOT.test(ua);
