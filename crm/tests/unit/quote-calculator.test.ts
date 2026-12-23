import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  calculatorConfigSchema,
  computeEstimate,
  DEFAULT_DISCLAIMER,
  disclaimerSchema,
  EstimateInputError
} from '../../src/server/quote-calculator/config';

// SPEC-S4-A5. Test-only sample numbers; the system ships with no prices.
const config = calculatorConfigSchema.parse({
  rounding: 100,
  projectTypes: [
    {
      key: 'kitchen',
      label: 'Kitchen',
      unit: 'sqft',
      lowPerUnit: 100,
      highPerUnit: 200,
      minTotal: 5000,
      minSize: 50,
      maxSize: 1000
    },
    {
      key: 'roof',
      label: 'Roof repair',
      unit: 'flat',
      lowPerUnit: 1500,
      highPerUnit: 4040
    }
  ],
  finishLevels: [
    { key: 'standard', label: 'Standard', multiplier: 1 },
    { key: 'premium', label: 'Premium', multiplier: 1.5 }
  ]
});

describe('SPEC-S4-A5 estimate rule', () => {
  it('SPEC-S4-A5-A1 gives a range from size, per-unit prices and the finish multiplier', () => {
    expect(
      computeEstimate(config, {
        projectType: 'kitchen',
        size: 200,
        finish: 'standard'
      })
    ).toMatchObject({ low: 20000, high: 40000 });
    expect(
      computeEstimate(config, {
        projectType: 'kitchen',
        size: '200',
        finish: 'premium'
      })
    ).toMatchObject({ low: 30000, high: 60000 });
  });
  it('SPEC-S4-A5-A1 applies the minimum total, rounds, and ignores size for a flat project', () => {
    expect(
      computeEstimate(config, {
        projectType: 'kitchen',
        size: 50,
        finish: 'standard'
      })
    ).toMatchObject({ low: 5000, high: 10000 });
    const flat = computeEstimate(config, {
      projectType: 'roof',
      size: 99999,
      finish: 'standard'
    });
    expect(flat).toMatchObject({ low: 1500, high: 4000 });
    expect(flat.size).toBe(0);
  });
  it('SPEC-S4-A5-A1 never returns high below low', () => {
    for (const size of [50, 51, 333, 1000])
      for (const finish of ['standard', 'premium']) {
        const e = computeEstimate(config, {
          projectType: 'kitchen',
          size,
          finish
        });
        expect(e.high).toBeGreaterThanOrEqual(e.low);
      }
  });
  it('SPEC-S4-A5-A2 refuses unknown options and sizes that are missing, not numbers or out of range', () => {
    const bad = (i: object) => {
      try {
        computeEstimate(config, i as never);
      } catch (e) {
        return (e as EstimateInputError).fieldErrors;
      }
      return null;
    };
    expect(bad({ projectType: 'nope', finish: 'standard' })).toEqual({
      projectType: ['invalid_option']
    });
    expect(bad({ projectType: 'roof', finish: 'gold' })).toEqual({
      finish: ['invalid_option']
    });
    expect(bad({ projectType: 'kitchen', finish: 'standard' })).toEqual({
      size: ['invalid']
    });
    expect(bad({ projectType: 'kitchen', size: 'abc', finish: 'standard' })).toEqual({
      size: ['invalid']
    });
    expect(bad({ projectType: 'kitchen', size: 49, finish: 'standard' })).toEqual({
      size: ['out_of_range']
    });
    expect(bad({ projectType: 'kitchen', size: 1001, finish: 'standard' })).toEqual({
      size: ['out_of_range']
    });
    expect(bad({ projectType: 'kitchen', size: Infinity, finish: 'standard' })).toEqual({
      size: ['invalid']
    });
  });
});

describe('SPEC-S4-A5 config', () => {
  it('SPEC-S4-A5-A3 refuses high below low, duplicate keys and a disclaimer without not-a-guarantee', () => {
    const t = {
      key: 'a',
      label: 'A',
      unit: 'flat',
      lowPerUnit: 10,
      highPerUnit: 20
    };
    const f = { key: 'f', label: 'F', multiplier: 1 };
    expect(
      calculatorConfigSchema.safeParse({
        projectTypes: [{ ...t, highPerUnit: 5 }],
        finishLevels: [f]
      }).success
    ).toBe(false);
    expect(
      calculatorConfigSchema.safeParse({
        projectTypes: [t, t],
        finishLevels: [f]
      }).success
    ).toBe(false);
    expect(
      calculatorConfigSchema.safeParse({
        projectTypes: [t],
        finishLevels: [f, f]
      }).success
    ).toBe(false);
    expect(
      calculatorConfigSchema.safeParse({
        projectTypes: [t],
        finishLevels: [f],
        extra: 1
      }).success
    ).toBe(false);
    expect(
      disclaimerSchema.safeParse('This is a rough number for planning only, please call us.')
        .success
    ).toBe(false);
    expect(disclaimerSchema.safeParse(DEFAULT_DISCLAIMER).success).toBe(true);
    expect(
      disclaimerSchema.safeParse('Rough numbers only. NOT A GUARANTEE of price.').success
    ).toBe(true);
  });
  it('SPEC-S4-A5-A6 the default wording is the approved line', () => {
    expect(DEFAULT_DISCLAIMER).toBe(
      'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.'
    );
  });
});

describe('SPEC-S4-A5 cannot send', () => {
  it('SPEC-S4-A5-A13 the module imports no sender, provider or gate', () => {
    const dir = join(__dirname, '../../src/server/quote-calculator');
    for (const f of readdirSync(dir)) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(
        /outbound|providers\/|twilio|resend|sendMessage|from '\.\.\/(sms|email|messaging)/i
      );
    }
  });
});

describe('SPEC-S4-A5 flag', () => {
  it('SPEC-S4-A5-A14 the flag is registered and off by default', async () => {
    const { envSchema } = await import('../../src/server/env');
    const registry = readFileSync(join(__dirname, '../../../docs/saas/FLAG-REGISTRY.md'), 'utf8');
    expect(registry).toMatch(/`QUOTE_CALCULATOR_PUBLIC_ENABLED` \| `false`/);
    expect(envSchema.shape.QUOTE_CALCULATOR_PUBLIC_ENABLED.parse(undefined)).toBe(false);
  });
});
