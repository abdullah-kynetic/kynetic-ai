import { describe, expect, it } from 'vitest';
import { auditInputsSchema, toStored } from '@/server/agency/audit-inputs-schema';

const good = {
  dealId: '11111111-1111-4111-8111-111111111111',
  newLeadsPerMonth: 40,
  leadToJobRatePct: 25,
  missedCallsPerMonth: 12,
  quotesPerMonth: 18,
  quoteCloseRatePct: 30,
  pastContacts: 900,
  avgJobRevenueDollars: 24000,
  locations: 1,
  founder: false
};
const issues = (v: unknown) => {
  const r = auditInputsSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'));
};

describe('audit inputs validation', () => {
  it('SPEC-PR-11-A3: accepts a complete set of numbers', () => {
    expect(issues(good)).toEqual([]);
  });

  it('SPEC-PR-11-A3: refuses rates outside 0 to 100 percent and names the field', () => {
    expect(issues({ ...good, leadToJobRatePct: 101 })).toEqual(['leadToJobRatePct']);
    expect(issues({ ...good, quoteCloseRatePct: -1 })).toEqual(['quoteCloseRatePct']);
  });

  it('SPEC-PR-11-A3: refuses fractional or out-of-range counts and locations below 1 or above 100', () => {
    expect(issues({ ...good, newLeadsPerMonth: 1.5 })).toEqual(['newLeadsPerMonth']);
    expect(issues({ ...good, missedCallsPerMonth: 100001 })).toEqual(['missedCallsPerMonth']);
    expect(issues({ ...good, locations: 0 })).toEqual(['locations']);
    expect(issues({ ...good, locations: 101 })).toEqual(['locations']);
  });

  it('SPEC-PR-11-A3: refuses a missing number, a stray field and a note over 500 characters', () => {
    const { quotesPerMonth: _q, ...rest } = good;
    expect(issues(rest)).toEqual(['quotesPerMonth']);
    expect(issues({ ...good, extra: 1 })).toEqual(['']);
    expect(issues({ ...good, note: 'x'.repeat(501) })).toEqual(['note']);
  });

  it('SPEC-PR-11-A4: converts percent to basis points and dollars to cents exactly', () => {
    const s = toStored(
      auditInputsSchema.parse({
        ...good,
        leadToJobRatePct: 12.5,
        avgJobRevenueDollars: 19.99
      })
    );
    expect(s.leadToJobRateBps).toBe(1250);
    expect(s.avgJobRevenueCents).toBe(1999);
    expect(
      toStored(auditInputsSchema.parse({ ...good, avgJobRevenueDollars: 0.29 })).avgJobRevenueCents
    ).toBe(29);
    expect(
      toStored(auditInputsSchema.parse({ ...good, quoteCloseRatePct: 33.33 })).quoteCloseRateBps
    ).toBe(3333);
  });
});
