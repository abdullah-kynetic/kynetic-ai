import { z } from 'zod';

// SPEC-1-08-A7. The text a client may send to a caller they missed. Short, names the business, no
// links, no promises. Tokens are filled at send time.
export const DEFAULT_MISSED_CALL_BODY =
  'Sorry we missed your call to {business}. Reply here and our team will get back to you. Reply STOP to opt out.';
export const MISSED_CALL_MAX_CHARS = 320;
const ALLOWED_TOKENS = new Set(['business', 'callback_number']);
const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|us|app|biz|info)\b/i;

export const missedCallBodySchema = z
  .string()
  .trim()
  .min(1)
  .max(MISSED_CALL_MAX_CHARS)
  .refine((v) => v.includes('{business}'), {
    message: 'The text must include {business}.'
  })
  .refine((v) => !LINK.test(v), {
    message: 'Links are not allowed in a missed-call text.'
  })
  .refine((v) => [...v.matchAll(/\{([^}]*)\}/g)].every((m) => ALLOWED_TOKENS.has(m[1] ?? '')), {
    message: 'Only {business} and {callback_number} can be used.'
  });

export function validateMissedCallBody(
  body: string
): { ok: true; body: string } | { ok: false; error: string } {
  const r = missedCallBodySchema.safeParse(body);
  return r.success
    ? { ok: true, body: r.data }
    : { ok: false, error: r.error.issues[0]?.message ?? 'Invalid text.' };
}

export function fillMissedCallBody(
  body: string,
  vars: { business: string; callbackNumber?: string | null }
): string {
  return body
    .replaceAll('{business}', vars.business)
    .replaceAll('{callback_number}', vars.callbackNumber ?? '');
}
