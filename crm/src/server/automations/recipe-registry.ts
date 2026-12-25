import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ModuleKey } from '../modules/keys';
import {
  MISSED_CALL_DELAY_SECONDS,
  MISSED_CALL_DRAFT_BODY,
  QUOTE_FOLLOWUP_MAX,
  SPEED_TO_LEAD_DRAFT_TEMPLATE
} from './message-rules';

// SPEC-4-S1-03. One typed, defaulted settings schema per recipe. The registry keys must equal the
// `automation_templates` rows (tests/unit/recipe-registry.test.ts). A recipe's on/off and settings live
// in one `automations` row; this registry says what the settings may contain.

/** Merge fields a message template may use. Anything else is refused. */
export const MERGE_FIELDS = ['firstName', 'businessName', 'serviceName'] as const;

const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|us|ai|app|link|ly|me)\b)/i;

/** Plain text with allow-listed merge fields only, and no link of any kind. */
export function templateProblem(text: string): string | null {
  if (LINK_RE.test(text)) return 'links_not_allowed';
  for (const m of text.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)) {
    if (!(MERGE_FIELDS as readonly string[]).includes(m[1]!)) return 'unknown_merge_field';
  }
  if (/\{\{|\}\}/.test(text.replace(/\{\{\s*[^}]*?\s*\}\}/g, ''))) return 'bad_merge_syntax';
  return null;
}

/** A message template field with its own default wording (draft wording from message-rules.ts). */
const templateWith = (fallback: string) =>
  z
    .string()
    .max(600)
    .default(fallback)
    .superRefine((v, ctx) => {
      const problem = templateProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });
const template = templateWith('');

const common = {
  delayMinutes: z.number().int().min(0).max(1440).default(5),
  maxAttempts: z.number().int().min(1).max(5).default(3),
  messageTemplate: template
};

export type RecipeDef = {
  moduleKey: ModuleKey | null;
  shape: z.ZodRawShape;
  /** Counsel must review the wording before this can run (KI-002). */
  needsCounsel: boolean;
  /** True for recipes that need an approved agent (SPEC-4-09). */
  agent: boolean;
};

export const RECIPES = {
  speed_to_lead: {
    moduleKey: 'alex_core',
    shape: {
      ...common,
      messageTemplate: templateWith(SPEED_TO_LEAD_DRAFT_TEMPLATE)
    },
    needsCounsel: false,
    agent: false
  },
  reactivation: {
    moduleKey: 'reactivation',
    shape: {
      ...common,
      maxContactsPerDay: z.number().int().min(1).max(50).default(10)
    },
    needsCounsel: true,
    agent: false
  },
  quote_followup: {
    moduleKey: 'quote_followup',
    shape: {
      ...common,
      // At most four follow-ups (message-rules.ts QUOTE_FOLLOWUP_MAX).
      maxAttempts: z.number().int().min(1).max(QUOTE_FOLLOWUP_MAX).default(QUOTE_FOLLOWUP_MAX),
      followUpDays: z.number().int().min(1).max(30).default(2)
    },
    needsCounsel: false,
    agent: false
  },
  appointment_reminders: {
    moduleKey: 'alex_core',
    shape: {
      ...common,
      hoursBefore: z.number().int().min(1).max(72).default(24)
    },
    needsCounsel: false,
    agent: false
  },
  no_show_recovery: {
    moduleKey: 'alex_core',
    shape: {
      ...common,
      delayMinutes: z.number().int().min(0).max(1440).default(60)
    },
    needsCounsel: false,
    agent: false
  },
  missed_call_textback: {
    moduleKey: 'missed_call_textback',
    // The first text waits 5 to 30 seconds. `delayMinutes` is replaced by `delaySeconds`; the recipe
    // key and the stored automation row are unchanged, and an old stored `delayMinutes` is dropped on read.
    shape: {
      maxAttempts: common.maxAttempts,
      messageTemplate: templateWith(
        MISSED_CALL_DRAFT_BODY.replaceAll('{business}', '{{businessName}}')
      ),
      delaySeconds: z
        .number()
        .int()
        .min(MISSED_CALL_DELAY_SECONDS.min)
        .max(MISSED_CALL_DELAY_SECONDS.max)
        .default(MISSED_CALL_DELAY_SECONDS.default)
    },
    needsCounsel: false,
    agent: false
  }
} as unknown as Record<RecipeKey, RecipeDef>;

export type RecipeKey =
  | 'speed_to_lead'
  | 'reactivation'
  | 'quote_followup'
  | 'appointment_reminders'
  | 'no_show_recovery'
  | 'missed_call_textback';

export const RECIPE_KEYS = Object.keys(RECIPES) as RecipeKey[];

export function isRecipeKey(k: string): k is RecipeKey {
  return Object.prototype.hasOwnProperty.call(RECIPES, k);
}

/** Settings a client may write: no unknown keys. */
export const writeSchema = (key: RecipeKey) => z.strictObject(RECIPES[key].shape);
/** Settings as read: unknown stored keys are dropped, every default applied. */
export const readSchema = (key: RecipeKey) => z.object(RECIPES[key].shape);

export function defaultsFor(key: RecipeKey): Record<string, unknown> {
  return readSchema(key).parse({});
}

/** Stable hash of a settings object (keys sorted), for quick compare. */
export function configHash(settings: Record<string, unknown>): string {
  const sorted = JSON.stringify(
    Object.fromEntries(Object.entries(settings).sort(([a], [b]) => a.localeCompare(b)))
  );
  return createHash('sha256').update(sorted).digest('hex').slice(0, 16);
}

/** Plain-word labels for the settings form (SPEC-4-S1-03 section 10). A key missing here shows as-is. */
const FIELD_LABELS: Record<string, { label: string; hint?: string }> = {
  delayMinutes: { label: 'Minutes to wait before the first message' },
  delaySeconds: {
    label: 'Seconds to wait before the first text',
    hint: 'Between 5 and 30 seconds after the missed call.'
  },
  maxAttempts: { label: 'Most messages to one person' },
  messageTemplate: {
    label: 'Message text',
    hint: `Plain text, no links. You may use ${MERGE_FIELDS.map((f) => `{{${f}}}`).join(', ')}.`
  },
  maxContactsPerDay: { label: 'Most people to contact in one day' },
  followUpDays: { label: 'Days between follow-ups' },
  hoursBefore: { label: 'Hours before the visit to remind' }
};

export type RecipeField =
  | {
      name: string;
      kind: 'number';
      label: string;
      hint?: string;
      min?: number;
      max?: number;
      defaultValue: number;
    }
  | {
      name: string;
      kind: 'text';
      label: string;
      hint?: string;
      maxLength?: number;
      defaultValue: string;
    };

/** The form a recipe's settings screen shows, read from the registry schema so the two never drift. */
export function recipeFields(key: RecipeKey): RecipeField[] {
  return Object.entries(RECIPES[key].shape).map(([name, schema]) => {
    let s = schema as z.ZodType;
    let defaultValue: unknown;
    if (s instanceof z.ZodDefault) {
      defaultValue = (s.def as { defaultValue: unknown }).defaultValue;
      s = s.def.innerType as z.ZodType;
    }
    const words = FIELD_LABELS[name] ?? { label: name };
    if (s instanceof z.ZodNumber) {
      return {
        name,
        kind: 'number' as const,
        ...words,
        min: s.minValue ?? undefined,
        max: s.maxValue ?? undefined,
        defaultValue: Number(defaultValue ?? 0)
      };
    }
    if (s instanceof z.ZodString) {
      return {
        name,
        kind: 'text' as const,
        ...words,
        maxLength: s.maxLength ?? undefined,
        defaultValue: String(defaultValue ?? '')
      };
    }
    throw new Error(`recipe ${key}: field ${name} has a type the settings form cannot show`);
  });
}
