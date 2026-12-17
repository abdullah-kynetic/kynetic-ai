import { describe, expect, it } from 'vitest';
import { signStripePayload, verifyStripeSignature } from '@/server/billing/signature';

const body = '{"id":"evt_1"}';
const now = 1_800_000_000;

describe('SPEC-3-01-A9 signature verify', () => {
  it('SPEC-3-01-A9 accepts a good signature and a rotated secret (two v1)', () => {
    const old = signStripePayload(body, 'old_secret', now);
    const fresh = signStripePayload(body, 'new_secret', now).split(',')[1];
    expect(verifyStripeSignature(body, old, ['old_secret'], { nowSec: now }).ok).toBe(true);
    expect(
      verifyStripeSignature(body, `${old},${fresh}`, ['new_secret'], {
        nowSec: now
      }).ok
    ).toBe(true);
  });
  it('SPEC-3-01-A9 rejects a wrong secret, a changed body, a missing header and a malformed header', () => {
    const h = signStripePayload(body, 's', now);
    expect(verifyStripeSignature(body, h, ['other'], { nowSec: now })).toMatchObject({
      reason: 'mismatch'
    });
    expect(verifyStripeSignature(body + ' ', h, ['s'], { nowSec: now })).toMatchObject({
      reason: 'mismatch'
    });
    expect(verifyStripeSignature(body, null, ['s'], { nowSec: now })).toMatchObject({
      reason: 'missing'
    });
    expect(verifyStripeSignature(body, 't=abc', ['s'], { nowSec: now })).toMatchObject({
      reason: 'malformed'
    });
  });
  it('SPEC-3-01-A2 rejects a timestamp more than 300 seconds old or ahead', () => {
    const h = signStripePayload(body, 's', now - 301);
    expect(verifyStripeSignature(body, h, ['s'], { nowSec: now })).toMatchObject({
      reason: 'stale'
    });
    expect(
      verifyStripeSignature(body, signStripePayload(body, 's', now - 300), ['s'], { nowSec: now })
        .ok
    ).toBe(true);
    expect(
      verifyStripeSignature(body, signStripePayload(body, 's', now + 301), ['s'], { nowSec: now })
        .ok
    ).toBe(false);
  });
});
