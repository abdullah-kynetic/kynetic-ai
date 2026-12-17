import { z } from 'zod';
import { ValidationError } from '../errors';

// SPEC-3-04 section 3. Exact integer arithmetic only. Line total = round(quantity x unit price), half up
// to the cent. Tax = round(sum of taxable lines x rate), half up. The rate is typed per document in
// basis points (825 = 8.25 percent); there is no tax table (SPEC-3-10). Optional lines are shown to the
// customer but are not part of the total in v1 (OQ-3-09).

export const lineInputSchema = z.object({
  description: z.string().trim().min(1).max(500),
  /** Up to three decimals. */
  quantity: z.number().positive().max(999_999_999).multipleOf(0.001),
  unitPriceMinor: z.number().int().min(0).max(100_000_000_00),
  taxable: z.boolean().default(false),
  optional: z.boolean().default(false)
});
export type LineInput = z.input<typeof lineInputSchema>;
export type LineParsed = z.output<typeof lineInputSchema>;

/** round-half-up of (quantity x unitPrice), with quantity carried as thousandths. */
export function lineTotalMinor(quantity: number, unitPriceMinor: number): number {
  const milli = BigInt(Math.round(quantity * 1000));
  const product = milli * BigInt(unitPriceMinor);
  return Number((product + BigInt(500)) / BigInt(1000));
}

/** round-half-up of (amount x bps / 10000). */
export function taxMinor(taxableMinor: number, rateBps: number): number {
  return Number((BigInt(taxableMinor) * BigInt(rateBps) + BigInt(5000)) / BigInt(10000));
}

/**
 * SPEC-3-10 section 11: the tax share of everything refunded so far on one invoice. Pro rata to the
 * invoice total, half up; once the whole total is refunded it is exactly the invoice's tax, so any
 * rounding remainder lands on the last refund. A refund's own share is the difference between the
 * share after it and the share before it, which is why repeated partial refunds never drift.
 */
export function taxRefundedMinor(refundedMinor: number, totalMinor: number, invTaxMinor: number) {
  if (invTaxMinor <= 0 || totalMinor <= 0 || refundedMinor <= 0) return 0;
  if (refundedMinor >= totalMinor) return invTaxMinor;
  const num = BigInt(refundedMinor) * BigInt(invTaxMinor);
  return Number((num * BigInt(2) + BigInt(totalMinor)) / (BigInt(totalMinor) * BigInt(2)));
}

/** The tax share of one refund, given what was refunded on the invoice before it. */
export function refundTaxShareMinor(
  refundedBeforeMinor: number,
  amountMinor: number,
  totalMinor: number,
  invTaxMinor: number
) {
  return (
    taxRefundedMinor(refundedBeforeMinor + amountMinor, totalMinor, invTaxMinor) -
    taxRefundedMinor(refundedBeforeMinor, totalMinor, invTaxMinor)
  );
}

export type ComputedLine = LineParsed & { position: number; lineTotalMinor: number };
export type ComputedTotals = {
  lines: ComputedLine[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
};

export function computeTotals(lines: LineInput[], taxRateBps: number): ComputedTotals {
  if (!Number.isInteger(taxRateBps) || taxRateBps < 0 || taxRateBps > 2500) {
    throw new ValidationError({ taxRateBps: ['out_of_range'] });
  }
  const parsed = lines.map((l, i) => {
    const r = lineInputSchema.safeParse(l);
    if (!r.success) throw new ValidationError({ [`lines.${i}`]: ['invalid'] });
    return r.data;
  });
  const computed: ComputedLine[] = parsed.map((l, position) => ({
    ...l,
    position,
    lineTotalMinor: lineTotalMinor(l.quantity, l.unitPriceMinor)
  }));
  const counted = computed.filter((l) => !l.optional);
  const subtotal = counted.reduce((s, l) => s + l.lineTotalMinor, 0);
  const taxable = counted.filter((l) => l.taxable).reduce((s, l) => s + l.lineTotalMinor, 0);
  const tax = taxMinor(taxable, taxRateBps);
  return { lines: computed, subtotalMinor: subtotal, taxMinor: tax, totalMinor: subtotal + tax };
}
