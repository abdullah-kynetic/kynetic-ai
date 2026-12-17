import { z } from 'zod';
import { AppError } from '../errors';

// SPEC-5-03 section 5 and 12. The JSON body of the public submit route: strict (unknown keys refused),
// shallow (depth 5 at most), and only the keys a browser may send. Tenant, source, external id and
// consent text are not among them; the server derives those.

export const SUBMIT_BODY_MAX_BYTES = 16_000;
export const SUBMIT_BODY_MAX_DEPTH = 5;

const fieldValue = z.union([z.string(), z.array(z.string()).max(50), z.boolean(), z.number()]);

export const submitBodySchema = z.strictObject({
  values: z.record(z.string().max(64), fieldValue),
  consent: z.record(z.string().max(64), z.boolean()).optional(),
  attribution: z.record(z.string().max(64), z.string().max(2000)).optional(),
  _hp: z.string().max(200).optional(),
  _t: z.string().max(200).optional(),
  clientSubmissionId: z.string().max(128).optional(),
  pageUrl: z.string().max(2000).optional()
});
export type SubmitBody = z.output<typeof submitBodySchema>;

function depth(v: unknown, level = 1): number {
  if (v === null || typeof v !== 'object') return level - 1;
  let max = level;
  for (const child of Object.values(v as Record<string, unknown>))
    max = Math.max(max, depth(child, level + 1));
  return max;
}

/** Throws VALIDATION_FAILED with field paths (never values) for anything but the allowed shape. */
export function parseSubmitBody(raw: string): SubmitBody {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { '': ['invalid_json'] }
    });
  }
  if (depth(json) > SUBMIT_BODY_MAX_DEPTH)
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { '': ['too_deep'] }
    });
  const parsed = submitBodySchema.safeParse(json);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of parsed.error.issues) {
    const keys = issue.code === 'unrecognized_keys' ? issue.keys : [''];
    for (const k of keys) {
      const path = [...issue.path.map(String), k].filter(Boolean).join('.') || '';
      (fieldErrors[path] ??= []).push(
        issue.code === 'unrecognized_keys' ? 'unknown_key' : 'invalid'
      );
    }
  }
  throw new AppError('VALIDATION_FAILED', { fieldErrors });
}
