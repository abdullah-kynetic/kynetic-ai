import { z } from 'zod';
import { normalizePhone } from '../../contacts/phone';

// The one estimate shape every source maps into: the manual screen, the signed webhook, and later a
// parser for a real Audatex/Qapter export. Strict, so an unknown key is refused rather than guessed.
// Nothing here assumes Audatex offers any particular export; see docs/audatex-estimate-intake.md.

export const ESTIMATE_BODY_MAX_BYTES = 16_000;
export const ESTIMATE_STATUSES = ['quoted', 'approved', 'declined'] as const;
export type EstimateStatus = (typeof ESTIMATE_STATUSES)[number];
export const ESTIMATE_PAYMENT_TYPES = ['insurance', 'out_of_pocket'] as const;

const text = (max: number) => z.string().trim().min(1).max(max);

const phoneSchema = z
  .string()
  .max(40)
  .transform((v, ctx) => {
    const e164 = normalizePhone(v);
    if (!e164) ctx.addIssue({ code: 'custom', message: 'phone' });
    return e164 ?? '';
  });

export const estimatePayloadSchema = z
  .strictObject({
    /** The estimate or workfile number from the estimating system. First choice for de-duplication. */
    estimateNumber: text(80).optional(),
    claimNumber: text(80).optional(),
    firstName: text(80),
    lastName: text(80).optional(),
    phone: phoneSchema,
    email: z.email().max(200).optional(),
    vehicle: z
      .strictObject({
        year: z.number().int().min(1900).max(2100).optional(),
        make: text(60).optional(),
        model: text(60).optional(),
        vin: text(40).optional()
      })
      .default({}),
    paymentType: z.enum(ESTIMATE_PAYMENT_TYPES),
    insurer: text(120).optional(),
    /** Estimate total in cents. */
    totalCents: z.number().int().min(0).max(100_000_000),
    status: z.enum(ESTIMATE_STATUSES).default('quoted'),
    /** Where the record came from, e.g. `manual`, `audatex_file`. */
    source: text(40).default('estimate_intake')
  })
  .superRefine((e, ctx) => {
    if (!e.estimateNumber && !e.claimNumber)
      ctx.addIssue({
        code: 'custom',
        path: ['estimateNumber'],
        message: 'estimate_or_claim_number_required'
      });
    if (e.paymentType === 'out_of_pocket' && e.insurer)
      ctx.addIssue({
        code: 'custom',
        path: ['insurer'],
        message: 'insurer_on_out_of_pocket'
      });
  });

export type EstimatePayload = z.output<typeof estimatePayloadSchema>;
export type EstimateInput = z.input<typeof estimatePayloadSchema>;

/** Stable de-duplication key: the estimate number, else the claim number. Case and spacing ignored. */
export function estimateKey(e: Pick<EstimatePayload, 'estimateNumber' | 'claimNumber'>): string {
  const raw = e.estimateNumber ?? e.claimNumber ?? '';
  return raw.replace(/\s+/g, '').toUpperCase();
}
