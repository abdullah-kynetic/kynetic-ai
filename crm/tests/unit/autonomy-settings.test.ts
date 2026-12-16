import { describe, expect, it } from 'vitest';
import { autonomyLimitsSchema } from '@/server/autonomy/settings';

const ok = {
  eligibleOrigins: ['inbound_inquiry'],
  maxAiTextsPerLeadDay: 2,
  maxAiTextsPerLeadWeek: 4,
  maxAiCallsPerLeadDay: 1,
  maxAiCallsPerLeadWeek: 3,
  maxAiContactsPerDay: 25,
  clearRefusalEndsAiContact: true,
  handoffTopics: ['emergency'],
  humanLineE164: '+15555550177',
  allowedClaims: {}
};

describe('SPEC-1-AUTO-A8 settings wider than the safe limits are rejected', () => {
  it('SPEC-1-AUTO-A8: accepts the defaults', () => {
    expect(autonomyLimitsSchema.safeParse(ok).success).toBe(true);
  });
  it('SPEC-1-AUTO-A8: rejects scraped or purchased origins and limits past the code caps', () => {
    for (const bad of [
      { eligibleOrigins: ['scraped'] },
      { eligibleOrigins: ['purchased'] },
      { maxAiCallsPerLeadDay: 4 },
      { maxAiCallsPerLeadWeek: 7 },
      { maxAiTextsPerLeadDay: 11 },
      { maxAiContactsPerDay: 501 },
      { maxAiTextsPerLeadDay: 5, maxAiTextsPerLeadWeek: 4 },
      { humanLineE164: '555-0100' }
    ]) {
      expect(autonomyLimitsSchema.safeParse({ ...ok, ...bad }).success, JSON.stringify(bad)).toBe(
        false
      );
    }
  });
});
