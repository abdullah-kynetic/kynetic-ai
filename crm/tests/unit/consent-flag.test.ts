import { describe, it, expect } from 'vitest';
import { consentFlags, CONSENT_LABEL } from '@/server/proposals/consent-flag';

const reactivation = {
  key: 'reactivation',
  name: 'Reactivation',
  needsConsent: true
};
const quote = {
  key: 'quote_follow_up',
  name: 'Quote follow-up',
  needsConsent: false
};

describe('SPEC-PR-04 reactivation consent flag', () => {
  it('SPEC-PR-04-A1 reactivation without consent on file is flagged', () => {
    const f = consentFlags({
      selected: [reactivation, quote],
      consentOnFile: false
    });
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ key: 'reactivation' });
    expect(f[0]!.message).toMatch(/not a block/i);
  });

  it('SPEC-PR-04-A2 reactivation with consent on file is not flagged', () => {
    expect(consentFlags({ selected: [reactivation], consentOnFile: true })).toEqual([]);
  });

  it('SPEC-PR-04-A3 systems that need no consent, or nothing selected, give no flag', () => {
    expect(consentFlags({ selected: [quote], consentOnFile: false })).toEqual([]);
    expect(consentFlags({ selected: [], consentOnFile: false })).toEqual([]);
  });

  it('SPEC-PR-04-A4 the catalog label reads Needs documented consent', () => {
    expect(CONSENT_LABEL).toBe('Needs documented consent');
  });
});
