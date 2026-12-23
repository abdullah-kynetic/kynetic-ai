import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { priceTerm } from '@/server/agency/contract-terms';

const base = {
  setupCents: 800000,
  monthlyCents: 160000,
  founderPercent: null,
  term: 'minimum' as const,
  termDiscount6Percent: 10,
  termDiscount12Percent: 15,
  goLiveDate: '2027-03-01'
};

describe('SPEC-PR-15 contract terms', () => {
  it('SPEC-PR-15-A1 founder then term discount stack multiplicatively and round to cents', () => {
    const r = priceTerm({ ...base, founderPercent: 30, term: '12' });
    expect(r.monthlyBeforeTermCents).toBe(112000);
    expect(r.monthlyCents).toBe(95200);
    const odd = priceTerm({ ...base, monthlyCents: 33333, founderPercent: 30, term: '6' });
    expect(odd.monthlyBeforeTermCents).toBe(23333);
    expect(odd.monthlyCents).toBe(21000);
  });

  it('SPEC-PR-15-A2 term discount never touches setup; founder does', () => {
    expect(priceTerm({ ...base, term: '12' }).setupCents).toBe(800000);
    expect(priceTerm({ ...base, term: '12', founderPercent: 30 }).setupCents).toBe(560000);
  });

  it('SPEC-PR-15-A3 term starts at go-live, minimum term ends 90 days later, no go-live gives null', () => {
    const r = priceTerm(base);
    expect(r.termStart).toBe('2027-03-01');
    expect(r.minimumTermEnd).toBe('2027-05-30');
    expect(priceTerm({ ...base, goLiveDate: '2027-12-01' }).minimumTermEnd).toBe('2028-02-29');
    const none = priceTerm({ ...base, goLiveDate: null });
    expect(none.termStart).toBeNull();
    expect(none.minimumTermEnd).toBeNull();
    expect(none.termEnd).toBeNull();
  });

  it('SPEC-PR-15-A4 minimum is full price month to month; 6 and 12 use the settings percents', () => {
    const m = priceTerm(base);
    expect(m).toMatchObject({
      monthlyCents: 160000,
      termDiscountPercent: 0,
      committedMonths: null
    });
    const six = priceTerm({ ...base, term: '6' });
    expect(six).toMatchObject({
      monthlyCents: 144000,
      termDiscountPercent: 10,
      committedMonths: 6
    });
    expect(six.termEnd).toBe('2027-09-01');
    const twelve = priceTerm({ ...base, term: '12', termDiscount12Percent: 20 });
    expect(twelve).toMatchObject({ monthlyCents: 128000, termDiscountPercent: 20 });
    expect(twelve.termEnd).toBe('2028-03-01');
  });

  it('SPEC-PR-15-A5 holds no percent or price constant', () => {
    const code = readFileSync(join(__dirname, '../../src/server/agency/contract-terms.ts'), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    expect(code).not.toMatch(/\b(?:10|15|30|25)\b/);
    expect(code).not.toMatch(/\b\d{4,}\b/);
  });
});
