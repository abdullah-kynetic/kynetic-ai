import { describe, expect, it } from 'vitest';
import {
  computeTotals,
  refundTaxShareMinor,
  taxMinor,
  taxRefundedMinor
} from '@/server/quotes/totals';

// SPEC-3-10-A1: tax is basis points, half up once per document; refunds give the tax back pro rata, and
// the last refund carries whatever rounding is left, so the tax given back never exceeds the tax charged.

describe('SPEC-3-10-A1 tax math', () => {
  it('SPEC-3-10-A1 basis-point tax rounds half up once per document, not per line', () => {
    expect(taxMinor(10000, 825)).toBe(825);
    expect(taxMinor(1, 5000)).toBe(1); // 0.5 cent rounds up
    expect(taxMinor(3, 1500)).toBe(0); // 0.45 cent rounds down
    const t = computeTotals(
      [
        { description: 'a', quantity: 1, unitPriceMinor: 333, taxable: true },
        { description: 'b', quantity: 1, unitPriceMinor: 333, taxable: true },
        { description: 'c', quantity: 1, unitPriceMinor: 333, taxable: true }
      ],
      825
    );
    // Per line would be 27 + 27 + 27 = 81; per document is round(999 x 8.25%) = 82.
    expect(t.taxMinor).toBe(82);
    expect(t.totalMinor).toBe(999 + 82);
  });

  it('SPEC-3-10-A1 refunds reverse tax pro rata with the remainder on the last refund', () => {
    const total = 1082; // 1000 + 82 tax
    const tax = 82;
    // Three refunds that together return everything.
    const parts = [333, 333, 416];
    let before = 0;
    const shares = parts.map((p) => {
      const s = refundTaxShareMinor(before, p, total, tax);
      before += p;
      return s;
    });
    expect(shares.reduce((a, b) => a + b, 0)).toBe(tax);
    expect(shares[0]).toBe(25); // round(333 x 82 / 1082) = 25.24
    expect(taxRefundedMinor(total, total, tax)).toBe(tax);
    // A partial refund never returns more tax than its share.
    expect(refundTaxShareMinor(0, 541, total, tax)).toBe(41);
    // No tax on the invoice: nothing to reverse.
    expect(refundTaxShareMinor(0, 500, 1000, 0)).toBe(0);
  });
});
