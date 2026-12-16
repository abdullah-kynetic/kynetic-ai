import { createHmac, timingSafeEqual } from 'node:crypto';

// SPEC-3-01 section 5. Stripe-Signature: t=<unix>,v1=<hex>[,v1=<hex>]. The signature covers the raw bytes,
// so callers pass the body exactly as received. Any one matching v1 is accepted (secret rotation).
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export type SignatureResult =
  | { ok: true }
  | { ok: false; reason: 'missing' | 'malformed' | 'stale' | 'mismatch' };

export function signStripePayload(rawBody: string, secret: string, timestampSec: number): string {
  const v1 = createHmac('sha256', secret).update(`${timestampSec}.${rawBody}`).digest('hex');
  return `t=${timestampSec},v1=${v1}`;
}

export function verifyStripeSignature(
  rawBody: string,
  header: string | null | undefined,
  secrets: string[],
  opts: { nowSec?: number; toleranceSec?: number } = {}
): SignatureResult {
  if (!header || secrets.length === 0) return { ok: false, reason: 'missing' };
  let t: number | null = null;
  const candidates: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.trim().split('=');
    if (k === 't' && v && /^\d+$/.test(v)) t = Number(v);
    else if (k === 'v1' && v && /^[0-9a-f]{64}$/i.test(v)) candidates.push(v.toLowerCase());
  }
  if (t === null || candidates.length === 0) return { ok: false, reason: 'malformed' };
  const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - t) > (opts.toleranceSec ?? SIGNATURE_TOLERANCE_SECONDS)) {
    return { ok: false, reason: 'stale' };
  }
  let matched = false;
  for (const secret of secrets) {
    const expected = Buffer.from(
      createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex'),
      'hex'
    );
    for (const c of candidates) {
      const got = Buffer.from(c, 'hex');
      if (got.length === expected.length && timingSafeEqual(got, expected)) matched = true;
    }
  }
  return matched ? { ok: true } : { ok: false, reason: 'mismatch' };
}
