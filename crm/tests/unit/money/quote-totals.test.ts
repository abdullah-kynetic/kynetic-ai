import { describe, expect, it } from 'vitest';
import { computeTotals, lineTotalMinor, taxMinor } from '@/server/quotes/totals';

describe('SPEC-3-04 quote totals', () => {
  it('SPEC-3-04-A1: a line rounds half up to the cent', () => {
    expect(lineTotalMinor(1, 1999)).toBe(1999);
    expect(lineTotalMinor(2.5, 1999)).toBe(4998); // 4997.5 rounds up
    expect(lineTotalMinor(0.333, 100)).toBe(33); // 33.3
    expect(lineTotalMinor(0.335, 100)).toBe(34); // 33.5 rounds up
    expect(lineTotalMinor(1.5, 3)).toBe(5); // 4.5 rounds up
  });

  it('SPEC-3-04-A1: tax rounds half up on the taxable sum, not per line', () => {
    expect(taxMinor(10000, 825)).toBe(825);
    expect(taxMinor(1001, 825)).toBe(83); // 82.58 -> 83
    expect(taxMinor(606, 825)).toBe(50); // 49.995 -> 50
    expect(taxMinor(0, 825)).toBe(0);
  });

  it('SPEC-3-04-A1: totals equal the sum of the lines and the tax, with decimal quantities', () => {
    const t = computeTotals(
      [
        {
          description: 'Shingles per square',
          quantity: 12.5,
          unitPriceMinor: 45000,
          taxable: true
        },
        { description: 'Labor', quantity: 1, unitPriceMinor: 250000 },
        {
          description: 'Optional gutter guards',
          quantity: 1,
          unitPriceMinor: 90000,
          optional: true
        }
      ],
      825
    );
    expect(t.lines.map((l) => l.lineTotalMinor)).toEqual([562500, 250000, 90000]);
    // The optional line is shown but not counted.
    expect(t.subtotalMinor).toBe(812500);
    expect(t.taxMinor).toBe(taxMinor(562500, 825));
    expect(t.totalMinor).toBe(t.subtotalMinor + t.taxMinor);
    expect(Number.isInteger(t.totalMinor)).toBe(true);
  });

  it('SPEC-3-04-A1: rejects a bad rate, a negative price and a zero quantity', () => {
    expect(() => computeTotals([], 2600)).toThrow();
    expect(() =>
      computeTotals([{ description: 'x', quantity: 1, unitPriceMinor: -1 }], 0)
    ).toThrow();
    expect(() =>
      computeTotals([{ description: 'x', quantity: 0, unitPriceMinor: 1 }], 0)
    ).toThrow();
    expect(() =>
      computeTotals([{ description: 'x', quantity: 1, unitPriceMinor: 1.5 }], 0)
    ).toThrow();
  });
});
