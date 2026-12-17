import { z } from 'zod';
import { CONSENT_CHANNELS } from '../consent/types';
import { normalizePhone } from '../leads/payload';
import { emailSchema } from '../validation';

// SPEC-5-01. The shape of a published form. Strict: unknown keys are refused.

export const FIELD_TYPES = [
  'text',
  'textarea',
  'phone',
  'email',
  'select',
  'multiselect',
  'date',
  'file'
] as const;

export const MAPS_TO = [
  'firstName',
  'lastName',
  'phone',
  'email',
  'serviceType',
  'projectType',
  'budget',
  'message',
  'address.line1',
  'address.city',
  'address.region',
  'address.postalCode',
  'businessState'
] as const;
export type MapsTo = (typeof MAPS_TO)[number];

const fieldSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  type: z.enum(FIELD_TYPES),
  label: z.string().min(1).max(120),
  helpText: z.string().max(300).optional(),
  required: z.boolean().default(false),
  maxLength: z.number().int().min(1).max(4000).optional(),
  options: z
    .array(z.strictObject({ value: z.string().min(1).max(100), label: z.string().min(1).max(120) }))
    .min(2)
    .max(30)
    .optional(),
  mapsTo: z.enum(MAPS_TO).nullable().default(null),
  // SPEC-5-06, file fields only. PDFs stay off until a scanner is in place (OQ-5-11); maxFiles may only
  // lower the per-submission limit of 5.
  allowPdf: z.boolean().optional(),
  maxFiles: z.number().int().min(1).max(5).optional()
});

const logicSchema = z.strictObject({
  show: z.string(),
  when: z.strictObject({
    field: z.string(),
    op: z.enum(['eq', 'neq', 'in']),
    value: z.union([z.string(), z.array(z.string())])
  })
});

const consentBlockSchema = z.strictObject({
  wordingKey: z.string().regex(/^[a-z0-9_]{3,40}$/),
  channel: z.enum(CONSENT_CHANNELS),
  // Pre-ticked consent is not valid express consent, so the schema only accepts false.
  defaultChecked: z.literal(false).default(false)
});

export const formDefinitionSchema = z
  .strictObject({
    fields: z.array(fieldSchema).min(1).max(40),
    logic: z.array(logicSchema).max(40).default([]),
    consent: z.strictObject({ blocks: z.array(consentBlockSchema).max(3) }).default({ blocks: [] }),
    antispam: z
      .strictObject({
        minFillSeconds: z.number().int().min(0).max(30).default(3),
        challenge: z.enum(['off', 'turnstile']).default('off')
      })
      .default({ minFillSeconds: 3, challenge: 'off' })
  })
  .superRefine((def, ctx) => {
    const order = new Map<string, number>();
    def.fields.forEach((f, i) => {
      if (order.has(f.key))
        ctx.addIssue({ code: 'custom', message: 'duplicate_key', path: ['fields', i, 'key'] });
      order.set(f.key, i);
      if (f.type !== 'file' && (f.allowPdf !== undefined || f.maxFiles !== undefined))
        ctx.addIssue({ code: 'custom', message: 'file_options_only', path: ['fields', i] });
      if ((f.type === 'select' || f.type === 'multiselect') && !f.options)
        ctx.addIssue({
          code: 'custom',
          message: 'options_required',
          path: ['fields', i, 'options']
        });
    });
    const targets = new Set<string>();
    def.fields.forEach((f, i) => {
      if (!f.mapsTo) return;
      if (targets.has(f.mapsTo))
        ctx.addIssue({
          code: 'custom',
          message: 'duplicate_target',
          path: ['fields', i, 'mapsTo']
        });
      targets.add(f.mapsTo);
    });
    const shown = new Set<string>();
    def.logic.forEach((r, i) => {
      const s = order.get(r.show);
      const w = order.get(r.when.field);
      if (s === undefined || w === undefined || w >= s)
        ctx.addIssue({ code: 'custom', message: 'logic_forward_reference', path: ['logic', i] });
      if (shown.has(r.show))
        ctx.addIssue({ code: 'custom', message: 'logic_duplicate', path: ['logic', i] });
      shown.add(r.show);
    });
    const wk = new Set<string>();
    def.consent.blocks.forEach((b, i) => {
      if (wk.has(b.wordingKey))
        ctx.addIssue({
          code: 'custom',
          message: 'duplicate_wording',
          path: ['consent', 'blocks', i]
        });
      wk.add(b.wordingKey);
    });
  });
export type FormDefinition = z.output<typeof formDefinitionSchema>;
export type FormField = FormDefinition['fields'][number];

const FORBIDDEN_LABELS = /card number|\bssn\b|social security/i;

/** Problems that block publishing but are not schema errors. Empty means publishable. */
export function publishProblems(def: FormDefinition): string[] {
  const out: string[] = [];
  const mapped = new Set(def.fields.map((f) => f.mapsTo));
  if (!mapped.has('phone') && !mapped.has('email')) out.push('map_phone_or_email');
  for (const f of def.fields)
    if (FORBIDDEN_LABELS.test(f.label) || FORBIDDEN_LABELS.test(f.helpText ?? ''))
      out.push(`forbidden_label:${f.key}`);
  return out;
}

/** True when the rule for `field` says it is visible given the earlier answers. */
export function isVisible(def: FormDefinition, field: FormField, values: Record<string, unknown>) {
  const rule = def.logic.find((r) => r.show === field.key);
  if (!rule) return true;
  const have = values[rule.when.field];
  const haveList = Array.isArray(have) ? have.map(String) : have == null ? [] : [String(have)];
  const want = rule.when.value;
  if (rule.when.op === 'eq') return haveList.includes(String(Array.isArray(want) ? want[0] : want));
  if (rule.when.op === 'neq')
    return !haveList.includes(String(Array.isArray(want) ? want[0] : want));
  const wantList = Array.isArray(want) ? want : [want];
  return haveList.some((h) => wantList.includes(h));
}

export type FieldErrors = Record<string, string[]>;

/**
 * Validates posted values against the pinned definition. A value posted for a hidden field is
 * refused (SPEC-5-01-A9). Returns the cleaned values keyed by field key.
 */
export function validateValues(
  def: FormDefinition,
  posted: Record<string, unknown>
): { values: Record<string, string | string[]>; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const values: Record<string, string | string[]> = {};
  const add = (k: string, m: string) => (errors[k] ??= []).push(m);
  const known = new Set(def.fields.map((f) => f.key));
  for (const k of Object.keys(posted)) if (!known.has(k)) add(k, 'unknown_field');
  for (const f of def.fields) {
    const raw = posted[f.key];
    const present =
      raw !== undefined && raw !== null && raw !== '' && !(Array.isArray(raw) && !raw.length);
    if (!isVisible(def, f, values)) {
      if (present) add(f.key, 'hidden_field');
      continue;
    }
    if (!present) {
      if (f.required) add(f.key, 'required');
      continue;
    }
    if (f.type === 'file') continue; // file refs are handled by SPEC-5-06
    if (f.type === 'multiselect') {
      const list = Array.isArray(raw) ? raw.map(String) : [String(raw)];
      const allowed = new Set(f.options?.map((o) => o.value));
      if (list.some((v) => !allowed.has(v))) add(f.key, 'invalid_option');
      else values[f.key] = list;
      continue;
    }
    if (typeof raw !== 'string') {
      add(f.key, 'invalid');
      continue;
    }
    const v = raw.trim();
    const max = f.maxLength ?? (f.type === 'textarea' ? 2000 : 200);
    if (v.length > max) add(f.key, 'too_long');
    else if (f.type === 'phone') {
      const e164 = normalizePhone(v);
      if (!e164) add(f.key, 'phone');
      else values[f.key] = e164;
    } else if (f.type === 'email') {
      const r = emailSchema.safeParse(v);
      if (!r.success) add(f.key, 'email');
      else values[f.key] = r.data;
    } else if (f.type === 'select') {
      if (!f.options?.some((o) => o.value === v)) add(f.key, 'invalid_option');
      else values[f.key] = v;
    } else if (f.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) add(f.key, 'date');
      else values[f.key] = v;
    } else values[f.key] = v;
  }
  return { values, errors };
}
