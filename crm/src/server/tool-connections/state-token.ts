import { createHmac, timingSafeEqual } from 'node:crypto';

/** Signed `state` for the connect callback: tenant, toolkit and an expiry, HMAC-SHA256, 10 minutes. */
export const STATE_TTL_MS = 10 * 60 * 1000;

const b64 = (s: string) => Buffer.from(s).toString('base64url');
const sign = (body: string, secret: string) =>
  createHmac('sha256', secret).update(body).digest('base64url');

export function signState(
  p: { tenantId: string; toolkit: string },
  secret: string,
  now = Date.now()
): string {
  const body = b64(JSON.stringify({ t: p.tenantId, k: p.toolkit, e: now + STATE_TTL_MS }));
  return `${body}.${sign(body, secret)}`;
}

export function verifyState(
  token: string,
  secret: string,
  now = Date.now()
): { tenantId: string; toolkit: string } | null {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString()) as {
      t: string;
      k: string;
      e: number;
    };
    if (typeof p.e !== 'number' || p.e < now) return null;
    return { tenantId: p.t, toolkit: p.k };
  } catch {
    return null;
  }
}
