import { createHmac, timingSafeEqual } from 'node:crypto';

// SPEC-6-04: stateless unsubscribe token. base64url(tenantId.addressHash.broadcastId.issuedAt).hmac
// The HMAC covers the tenant id, so a token cannot be replayed against another tenant.
export type UnsubscribeClaims = {
  tenantId: string;
  address: string;
  broadcastId: string | null;
  issuedAt: number;
};

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
const sign = (secret: string, body: string) =>
  createHmac('sha256', secret).update(body).digest('base64url');

/** Lower-cased, trimmed address; the form used for every suppression lookup. */
export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function createUnsubscribeToken(
  secret: string | undefined,
  c: {
    tenantId: string;
    address: string;
    broadcastId?: string | null;
    now?: Date;
  }
): string {
  if (!secret) throw new Error('EMAIL_UNSUB_SECRET is not set');
  const issuedAt = Math.floor((c.now ?? new Date()).getTime() / 1000);
  // the address travels in the token (base64url, not secret) so the public route can suppress it
  const body = b64(
    [c.tenantId, b64(normalizeAddress(c.address)), c.broadcastId ?? '-', issuedAt].join('.')
  );
  return `${body}.${sign(secret, body)}`;
}

/** Returns the claims, or null for any bad, tampered or unknown token (one generic failure, no oracle). */
export function verifyUnsubscribeToken(
  secret: string | undefined,
  token: string
): UnsubscribeClaims | null {
  if (!secret || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, mac] = parts as [string, string];
  const expected = sign(secret, body);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const fields = Buffer.from(body, 'base64url').toString('utf8').split('.');
  if (fields.length !== 4) return null;
  const [tenantId, addr, broadcast, issued] = fields as [string, string, string, string];
  const issuedAt = Number(issued);
  if (!tenantId || !addr || !Number.isFinite(issuedAt)) return null;
  return {
    tenantId,
    address: Buffer.from(addr, 'base64url').toString('utf8'),
    broadcastId: broadcast === '-' ? null : broadcast,
    issuedAt
  };
}
