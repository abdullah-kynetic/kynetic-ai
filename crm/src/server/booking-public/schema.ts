import { z } from 'zod';
import { normalizePhone } from '../leads/payload';

// SPEC-2-02: public booking input. Everything here is untrusted text from a stranger.

export const intakeQuestionSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  label: z.string().min(1).max(120),
  type: z.enum(['short_text', 'long_text', 'choice', 'yes_no']),
  required: z.boolean().default(false),
  options: z.array(z.string().min(1).max(60)).max(10).optional()
});
export type IntakeQuestion = z.infer<typeof intakeQuestionSchema>;
export const intakeQuestionsSchema = z.array(intakeQuestionSchema).max(8);

const text = (max: number) => z.string().trim().max(max);

export const bookInputSchema = z.strictObject({
  tenantSlug: z.string().regex(/^[a-z0-9-]{3,40}$/),
  serviceId: z.uuid(),
  startsAt: z.coerce.date(),
  idempotencyKey: z.string().min(8).max(64),
  name: text(120).min(1),
  phone: z
    .string()
    .max(40)
    .optional()
    .transform((v) => (v?.trim() ? v : undefined)),
  email: z
    .string()
    .trim()
    .max(254)
    .optional()
    .transform((v) => (v ? v : undefined)),
  answers: z.record(z.string(), z.string().max(2000)).default({}),
  smsConsent: z.boolean().default(false),
  /** SPEC-2-11. Opens one non-public service (the close call) for this visitor. */
  closeToken: z.string().max(100).optional(),
  /** Honeypot. Real people never see this input. */
  website: z.string().max(200).optional()
});
export type BookInput = z.infer<typeof bookInputSchema>;

export type FieldErrors = Record<string, string>;

/** Field errors for the fixed fields and the service's intake questions. Empty object means valid. */
export function validateBooking(
  input: BookInput,
  questions: IntakeQuestion[],
  settings: { requirePhone: boolean }
): { errors: FieldErrors; phone: string | null; email: string | null } {
  const errors: FieldErrors = {};
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (input.phone && !phone) errors.phone = 'Enter a valid phone number.';
  const email = input.email && z.email().safeParse(input.email).success ? input.email : null;
  if (input.email && !email) errors.email = 'Enter a valid email address.';
  if (!phone && !email && !errors.phone && !errors.email)
    errors.phone = 'Enter a phone number or an email address.';
  if (settings.requirePhone && !phone && !errors.phone)
    errors.phone = 'A phone number is required.';
  if (input.smsConsent && !phone && !errors.phone)
    errors.phone = 'Enter a phone number to get text messages.';
  for (const q of questions) {
    const a = (input.answers[q.id] ?? '').trim();
    if (q.required && !a) errors[`answers.${q.id}`] = 'This question is required.';
    else if (a && q.type === 'choice' && !(q.options ?? []).includes(a))
      errors[`answers.${q.id}`] = 'Pick one of the options.';
    else if (a && q.type === 'yes_no' && a !== 'yes' && a !== 'no')
      errors[`answers.${q.id}`] = 'Answer yes or no.';
  }
  return { errors, phone, email };
}
