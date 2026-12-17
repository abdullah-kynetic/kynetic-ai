import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// SPEC-6-05 section 3: a stateless click token, base64url(tenantId.messageId.index).hmac. It carries no
// URL: the route looks the target up in the message's frozen link map, so a token can never be turned
// into an open redirect. Signed with EMAIL_LINK_SECRET, kept apart from the unsubscribe secret (Q-15).

export type LinkClaims = { tenantId: string; messageId: string; index: number };

const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(`link:${body}`).digest('base64url');

export function createLinkToken(secret: string, c: LinkClaims): string {
  const body = Buffer.from([c.tenantId, c.messageId, c.index].join('.'), 'utf8').toString(
    'base64url'
  );
  return `${body}.${sign(secret, body)}`;
}

/** The claims, or null for any bad or tampered token (one generic failure). */
export function verifyLinkToken(secret: string | undefined, token: string): LinkClaims | null {
  if (!secret || typeof token !== 'string' || token.length > 400) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts as [string, string];
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(secret, body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const fields = Buffer.from(body, 'base64url').toString('utf8').split('.');
  if (fields.length !== 3) return null;
  const [tenantId, messageId, idx] = fields as [string, string, string];
  const index = Number(idx);
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(tenantId) || !uuid.test(messageId) || !Number.isInteger(index) || index < 0) {
    return null;
  }
  return { tenantId, messageId, index };
}

export function trackedUrl(baseUrl: string, token: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/l/${token}`;
}

export type ClickClass = 'human' | 'bot' | 'apple_proxy';

const BOT =
  /bot|crawl|spider|slurp|preview|scanner|scan|curl|wget|python|httpclient|java\/|go-http|okhttp|headless|phantom|barracuda|proofpoint|mimecast|safelinks|linkscanner|googleimageproxy|yahoomailproxy|microsoft office|ms-office|outlook-ios-android|zgrab|nessus|facebookexternalhit|slackbot|discordbot/i;

/**
 * SPEC-6-05-A6: security scanners and link previewers open links before a person does. HEAD requests,
 * an empty agent and known scanner agents are bots; Apple's privacy proxy sends a bare "Mozilla/5.0".
 * Only `human` clicks are counted.
 */
export function classifyClick(i: { method: string; userAgent: string | null }): ClickClass {
  const ua = (i.userAgent ?? '').trim();
  if (i.method.toUpperCase() === 'HEAD') return 'bot';
  if (!ua) return 'bot';
  if (ua === 'Mozilla/5.0') return 'apple_proxy';
  if (BOT.test(ua)) return 'bot';
  return 'human';
}

export const isCountedClick = (c: ClickClass) => c === 'human';

/** Clicks keep a hashed IP only (SPEC-6-05 section 12). */
export function hashIp(ip: string | null, salt: string): string | null {
  if (!ip) return null;
  return createHash('sha256').update(`${salt}:${ip}`).digest('hex').slice(0, 32);
}
