import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { computeValuePricing, type ValuePricingInput } from '@/server/agency/value-pricing';

// Fixtures mirror the migration seed (DN-19 is open; the numbers live only in the database).
const settings = {
  floorPercent: 50,
  ratioCapPercent: null,
  tenXMultiple: 10,
  extraLocationSetupPercent: 25,
  extraLocationMonthlyPercent: 30
};
const assumptions: Record<string, number> = {
  speed_to_lead_uplift_bps: 800,
  missed_call_recovery_bps: 2000,
  quote_followup_recovery_bps: 400,
  reactivation_rate_bps: 39,
  review_requests_uplift_bps: 300,
  scenario_expected_bps: 15000,
  scenario_optimistic_bps: 20000,
  typical_new_leads: 30,
  typical_lead_to_job_bps: 2500,
  typical_missed_calls: 12,
  typical_quotes: 10,
  typical_quote_close_bps: 3500,
  typical_past_contacts: 800,
  typical_avg_job_cents: 2_500_000
};
const five = [
  {
    key: 'speed_to_lead',
    anchorSetupCents: 200_000,
    anchorMonthlyCents: 40_000
  },
  {
    key: 'missed_call_textback',
    anchorSetupCents: 150_000,
    anchorMonthlyCents: 30_000
  },
  {
    key: 'quote_followup',
    anchorSetupCents: 200_000,
    anchorMonthlyCents: 40_000
  },
  {
    key: 'reactivation',
    anchorSetupCents: 150_000,
    anchorMonthlyCents: 30_000
  },
  {
    key: 'review_requests',
    anchorSetupCents: 100_000,
    anchorMonthlyCents: 20_000
  }
];
const typical = {
  newLeadsPerMonth: 30,
  leadToJobRateBps: 2500,
  missedCallsPerMonth: 12,
  quotesPerMonth: 10,
  quoteCloseRateBps: 3500,
  pastContacts: 800,
  avgJobRevenueCents: 2_500_000,
  locations: 1
};
const run = (audit: Partial<typeof typical>, over: Partial<ValuePricingInput> = {}) =>
  computeValuePricing({
    audit: { ...typical, ...audit },
    systems: five,
    settings,
    assumptions,
    ...over
  });

describe('SPEC-PR-12 value formula', () => {
  it('SPEC-PR-12-A1 typical remodeler pays $8,000 setup and $1,600/mo for all five', () => {
    const r = run({});
    expect(r.totals).toEqual({ setupCents: 800_000, monthlyCents: 160_000 });
    expect(r.scaleBps).toBe(10_000);
    expect(r.flag).toBeNull();
  });

  it('SPEC-PR-12-A2 typical remodeler is about 18.8x on the conservative scenario', () => {
    const m = run({}).scenarios.conservative.multiple;
    expect(m).toBeGreaterThan(18.7);
    expect(m).toBeLessThan(18.9);
  });

  it('SPEC-PR-12-A3 a small shop prices every system at the 50% floor', () => {
    const r = run({
      newLeadsPerMonth: 12,
      missedCallsPerMonth: 5,
      quotesPerMonth: 4,
      pastContacts: 320
    });
    expect(r.totals).toEqual({ setupCents: 400_000, monthlyCents: 80_000 });
    expect(r.lines.every((l) => l.ratioBps === 5000)).toBe(true);
    expect(r.flag).toBeNull();
  });

  it('SPEC-PR-12-A4 a large shop is uncapped and each system scales by its own ratio', () => {
    const r = run({
      newLeadsPerMonth: 300,
      missedCallsPerMonth: 120,
      quotesPerMonth: 100,
      pastContacts: 8000
    });
    expect(r.totals.setupCents).toBe(8_000_000);
    expect(r.totals.monthlyCents).toBe(1_600_000);
    const one = run({ pastContacts: 1600 });
    expect(one.lines.find((l) => l.key === 'reactivation')!.setupCents).toBe(300_000);
    expect(one.lines.find((l) => l.key === 'quote_followup')!.setupCents).toBe(200_000);
  });

  it('SPEC-PR-12-A5 a ratio cap setting, when set, limits the ratio', () => {
    const r = run({ pastContacts: 8000 }, { settings: { ...settings, ratioCapPercent: 200 } });
    expect(r.lines.find((l) => l.key === 'reactivation')!.setupCents).toBe(300_000);
  });

  it('SPEC-PR-12-A6 a low-value client is scaled down to 10x and flagged when it goes below the floor', () => {
    const r = run({ avgJobRevenueCents: 400_000 });
    expect(r.scaleBps).toBeLessThan(10_000);
    expect(r.scenarios.conservative.multiple).toBeGreaterThanOrEqual(10);
    expect(r.scenarios.conservative.multiple).toBeLessThan(10.05);
    expect(r.flag?.reason).toBe('below_floor_after_ten_x_check');
    expect(r.lines.every((l) => l.belowFloor)).toBe(true);
  });

  it('SPEC-PR-12-A7 a floor-priced client that still clears 10x gets no scale-down and no flag', () => {
    const r = run({ avgJobRevenueCents: 700_000 });
    expect(r.scaleBps).toBe(10_000);
    expect(r.flag).toBeNull();
    expect(r.totals).toEqual({ setupCents: 400_000, monthlyCents: 80_000 });
    expect(r.scenarios.conservative.multiple).toBeGreaterThan(10);
  });

  it('SPEC-PR-12-A8 scenarios are conservative, expected 1.5x and optimistic 2x of the same lift', () => {
    const s = run({}).scenarios;
    expect(s.expected.liftSixMonthCents).toBe(Math.round(s.conservative.liftSixMonthCents * 1.5));
    expect(s.optimistic.liftSixMonthCents).toBe(s.conservative.liftSixMonthCents * 2);
    expect(s.conservative.costSixMonthCents).toBe(800_000 + 6 * 160_000);
    expect(s.conservative.paybackMonths).not.toBeNull();
    expect(s.optimistic.paybackMonths!).toBeLessThan(s.conservative.paybackMonths!);
  });

  it('SPEC-PR-12-A9 each extra location adds 25% setup and 30% monthly', () => {
    const r = run({ locations: 3 });
    expect(r.totals).toEqual({ setupCents: 1_200_000, monthlyCents: 256_000 });
  });

  it('SPEC-PR-12-A10 pricing only the chosen systems; a system with no value model stays at anchor', () => {
    const r = run(
      {},
      {
        settings: { ...settings, tenXMultiple: 1 },
        systems: [
          five[2]!,
          {
            key: 'seo_full',
            anchorSetupCents: 250_000,
            anchorMonthlyCents: 100_000
          }
        ]
      }
    );
    expect(r.scaleBps).toBe(10_000);
    expect(r.lines.map((l) => l.setupCents)).toEqual([200_000, 250_000]);
    expect(r.lines[1]!.hasValueModel).toBe(false);
  });

  it('SPEC-PR-12-A11 the service and engine hold no price or percentage constant', () => {
    const root = join(__dirname, '../..');
    for (const f of [
      'src/server/agency/value-pricing.ts',
      'src/server/agency/value-pricing-service.ts'
    ]) {
      const code = readFileSync(join(root, f), 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('//'))
        .join('\n');
      expect(code).not.toMatch(/\b(?:floorPercent|tenXMultiple|founderPercent)\s*[:=]\s*\d/);
      expect(code).not.toMatch(/\b(?:5000|2500|8000|1600|18\.8)\b/);
    }
    expect(
      readFileSync(join(root, 'drizzle/1421_pricing_value_assumptions.sql'), 'utf8')
    ).toContain('speed_to_lead_uplift_bps');
  });
});

// S4-F3: the ten-times check runs on the price the client pays, after founder and term discounts.
describe('S4-F3 ten-times check after discounts', () => {
  const founder12 = { setup: 7_000, monthly: 6_300 }; // 30% founder, 10% twelve-month term
  it('S4-F3-A1 a client who clears 10x only after discounts is not scaled down', () => {
    const list = run({ avgJobRevenueCents: 560_000 });
    const paid = run({ avgJobRevenueCents: 560_000 }, { paidBps: founder12 });
    expect(list.scaleBps).toBeLessThan(10_000);
    expect(paid.scaleBps).toBe(10_000);
    expect(paid.flag).toBeNull();
    expect(paid.scenarios.conservative.multiple).toBeGreaterThanOrEqual(10);
    expect(paid.totals).toEqual({ setupCents: 400_000, monthlyCents: 80_000 });
  });
  it('S4-F3-A2 the paid totals and the conservative multiple use the discounted price (founder + 12 months)', () => {
    const r = run({ avgJobRevenueCents: 700_000 }, { paidBps: founder12 });
    expect(r.paid).toEqual({ setupCents: 280_000, monthlyCents: 50_400 });
    const c = r.scenarios.conservative;
    expect(c.costSixMonthCents).toBe(280_000 + 6 * 50_400);
    expect(c.multiple).toBeCloseTo(c.liftSixMonthCents / c.costSixMonthCents, 6);
  });
  it('S4-F3-A3 a low-value client is scaled until the paid price is 10x, and flagged below the floor', () => {
    const r = run({ avgJobRevenueCents: 300_000 }, { paidBps: founder12 });
    expect(r.scaleBps).toBeLessThan(10_000);
    expect(r.scenarios.conservative.multiple).toBeGreaterThanOrEqual(10);
    expect(r.scenarios.conservative.multiple).toBeLessThan(10.1);
    expect(r.flag?.reason).toBe('below_floor_after_ten_x_check');
  });
  it('S4-F3-A4 no discount reproduces the list-price result', () => {
    const a = run({ avgJobRevenueCents: 400_000 });
    const b = run({ avgJobRevenueCents: 400_000 }, { paidBps: { setup: 10_000, monthly: 10_000 } });
    expect(b).toEqual(a);
    expect(a.paid).toEqual(a.totals);
  });
});
