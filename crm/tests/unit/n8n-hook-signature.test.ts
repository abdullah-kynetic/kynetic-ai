import { describe, expect, it } from 'vitest';
import {
  HOOK_EVENTS,
  payloadViolations,
  signN8nEventV2,
  verifyN8nEventV2
} from '@/server/integrations/n8n';

const body = '{"id":"e1","name":"lead.created"}';
const secret = 'synthetic-secret';
const now = 1_800_000_000;
const ts = String(now);

// SPEC-4-S1-02-A1
describe('n8n hook v2 signature', () => {
  const sig = signN8nEventV2(body, ts, secret);
  it('SPEC-4-S1-02-A1: verifies a fresh request', () => {
    expect(sig.startsWith('sha256=')).toBe(true);
    expect(verifyN8nEventV2(body, ts, sig, secret, now + 10)).toBe(true);
  });
  it('SPEC-4-S1-02-A1: fails on a tampered body, wrong secret, wrong timestamp or missing header', () => {
    expect(verifyN8nEventV2(body + ' ', ts, sig, secret, now)).toBe(false);
    expect(verifyN8nEventV2(body, ts, sig, 'other', now)).toBe(false);
    expect(verifyN8nEventV2(body, String(now + 1), sig, secret, now)).toBe(false);
    expect(verifyN8nEventV2(body, ts, '', secret, now)).toBe(false);
    expect(verifyN8nEventV2(body, '', sig, secret, now)).toBe(false);
  });
  it('SPEC-4-S1-02-A1: fails on a stale timestamp (older than 300 seconds)', () => {
    expect(verifyN8nEventV2(body, ts, sig, secret, now + 301)).toBe(false);
    expect(verifyN8nEventV2(body, ts, sig, secret, now - 301)).toBe(false);
  });
});

// SPEC-4-S1-02-A5
describe('hook payloads are ids only', () => {
  it('SPEC-4-S1-02-A5: flags contact-detail fields at any depth', () => {
    expect(payloadViolations({ contactId: 'x', source: 'form' })).toEqual([]);
    expect(payloadViolations({ contactId: 'x', phone: '+1555' })).toEqual(['phone']);
    expect(payloadViolations({ a: { b: { Email: 'x@y.z' } } })).toEqual(['a.b.Email']);
    expect(payloadViolations({ body: 'hi', name: 'Pat' })).toEqual(['body', 'name']);
  });
  it('the catalog includes the three original events', () => {
    for (const e of ['lead.created', 'deal.stage_changed', 'call.completed'])
      expect(HOOK_EVENTS).toContain(e);
  });
});
