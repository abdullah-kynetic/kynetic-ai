import { describe, expect, it } from 'vitest';
import {
  billedMicros,
  billedMinor,
  describeRule,
  microsToMinor,
  monthTotals,
  type RebillRuleNumbers,
  type UsageDay
} from '@/server/billing/rebill-math';

const rule = (r: Partial<RebillRuleNumbers>): RebillRuleNumbers => ({
  mode: 'pass_through',
  markupBps: null,
  unitPriceMicros: null,
  includedUnits: null,
  minimumChargeMinor: null,
  ...r
});
const day = (d: Partial<UsageDay>): UsageDay => ({
  day: '2026-11-01',
  callSeconds: 0,
  callCostCents: 0,
  smsCount: 0,
  emailCount: 0,
  messageCostCents: 0,
  llmCostMicros: 0,
  costUnknown: false,
  ...d
});
const B = (n: number) => BigInt(n);

describe('SPEC-3-08 rebill math', () => {
  it('SPEC-3-08-A1 each mode is exact in integer micros and the month is rounded once', () => {
    // pass through: cost exactly.
    expect(billedMicros(rule({}), B(10), B(1_234_567))).toBe(B(1_234_567));
    // markup 12.5 percent (1250 bps) of 1,000,001 micros = 1,125,001.125, half up to 1,125,001.
    expect(billedMicros(rule({ mode: 'markup_pct', markupBps: 1250 }), B(0), B(1_000_001))).toBe(
      B(1_125_001)
    );
    // per unit: 1,240 minutes at 0.019 dollars (19,000 micros).
    expect(billedMicros(rule({ mode: 'per_unit', unitPriceMicros: 19_000 }), B(1240), B(0))).toBe(
      B(23_560_000)
    );
    // included then overage: 1,000 included, 240 over at 19,000 micros; under the allowance is 0.
    const over = rule({
      mode: 'included_then_overage',
      includedUnits: 1000,
      unitPriceMicros: 19_000
    });
    expect(billedMicros(over, B(1240), B(0))).toBe(B(4_560_000));
    expect(billedMicros(over, B(900), B(0))).toBe(B(0));

    // Rounding: micros to cents half up, away from zero for credits.
    expect(microsToMinor(B(4_999))).toBe(B(0));
    expect(microsToMinor(B(5_000))).toBe(B(1));
    expect(microsToMinor(B(-5_000))).toBe(B(-1));
    // Minimum charge applies after the single rounding.
    expect(billedMinor(rule({ minimumChargeMinor: 500 }), B(0), B(10_000))).toBe(B(500));

    // Thirty days of 0.4 cents of LLM cost each: per-day rounding would give 0, the month gives 12 cents.
    const days = Array.from({ length: 30 }, (_, i) =>
      day({ day: `2026-11-${String(i + 1).padStart(2, '0')}`, llmCostMicros: 4_000 })
    );
    const llm = monthTotals(days).find((t) => t.meter === 'llm')!;
    expect(llm.costMicros).toBe(B(120_000));
    expect(billedMinor(rule({}), llm.units, llm.costMicros)).toBe(B(12));

    // Minutes are the ceiling of the month's total seconds over 60, not a per-day ceiling.
    const voice = monthTotals([day({ callSeconds: 61 }), day({ callSeconds: 59 })]).find(
      (t) => t.meter === 'voice_minutes'
    )!;
    expect(voice.units).toBe(B(2));

    expect(describeRule('voice_minutes', rule({ mode: 'markup_pct', markupBps: 1250 }))).toBe(
      'voice_minutes: our cost plus 12.50%'
    );
  });
});
