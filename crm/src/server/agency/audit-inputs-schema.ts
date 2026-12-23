import { z } from 'zod';

// SPEC-PR-11. Pure validation and unit conversion for the audit numbers; no database here.

const count = (max = 100_000) => z.number().int().min(0).max(max);
const twoDecimals = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const percent = z.number().min(0).max(100).refine(twoDecimals, 'at_most_two_decimals');
const dollars = z.number().min(0).max(10_000_000).refine(twoDecimals, 'at_most_two_decimals');

export const auditInputsSchema = z
  .strictObject({
    dealId: z.uuid().optional(),
    prospectId: z.uuid().optional(),
    newLeadsPerMonth: count(),
    leadToJobRatePct: percent,
    missedCallsPerMonth: count(),
    quotesPerMonth: count(),
    quoteCloseRatePct: percent,
    pastContacts: count(10_000_000),
    avgJobRevenueDollars: dollars,
    locations: z.number().int().min(1).max(100),
    founder: z.boolean(),
    note: z.string().trim().max(500).optional()
  })
  .refine((v) => Boolean(v.dealId) !== Boolean(v.prospectId), {
    message: 'exactly_one_of_deal_or_prospect',
    path: ['dealId']
  });

export type AuditInputsInput = z.output<typeof auditInputsSchema>;

/** Form units (percent, dollars) to stored units (basis points, cents). */
export function toStored(v: AuditInputsInput) {
  return {
    newLeadsPerMonth: v.newLeadsPerMonth,
    leadToJobRateBps: Math.round(v.leadToJobRatePct * 100),
    missedCallsPerMonth: v.missedCallsPerMonth,
    quotesPerMonth: v.quotesPerMonth,
    quoteCloseRateBps: Math.round(v.quoteCloseRatePct * 100),
    pastContacts: v.pastContacts,
    avgJobRevenueCents: Math.round(v.avgJobRevenueDollars * 100),
    locations: v.locations,
    founder: v.founder,
    note: v.note ?? ''
  };
}
