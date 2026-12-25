import { z } from 'zod';
import { isValidTimeZone } from '../consent/quiet-hours';

// Rank-and-rent "lead site" accounts. A lead site is one static referral page (rank-and-rent/) that runs as
// a normal portal tenant. This file is the pure part: shapes, the honesty rules and phone helpers. No
// database, no provider, no clock. docs/rank-and-rent/STACK.md is the runbook.

export const LEAD_SITE_SOURCE = 'lead_site';
export const RECEPTIONIST_STACKS = ['pipecat', 'elevenlabs'] as const;
export type ReceptionistStack = (typeof RECEPTIONIST_STACKS)[number];
export const STACK_LABELS: Record<ReceptionistStack, string> = {
  pipecat: 'Pipecat (free open-source voice pipeline)',
  elevenlabs: 'ElevenLabs'
};

/** Said on every page and by the receptionist. The site is a go-between, never the provider. */
export const REFERRAL_DISCLOSURE =
  'This is a referral service. We connect callers with a local provider. We do not do the work ourselves.';

/** Claims a referral site must never make about itself (never the contractor, never licensed). */
const FORBIDDEN_CLAIMS: { re: RegExp; reason: string }[] = [
  {
    re: /\b(we|i)\s*(are|am|['\u2019]re|['\u2019]m)\s+(a\s+|an\s+)?(fully\s+)?(licensed|insured|bonded|certified)\b/i,
    reason: 'claims a license or insurance'
  },
  { re: /\blicensed\b/i, reason: 'mentions licensing (not used in any disclosure)' },
  { re: /\blicense\s*(no\.?|number|#)\s*[:#]?\s*\w+/i, reason: 'states a license number' },
  {
    re: /\b(our|my)\s+(crew|crews|technicians?|trucks?|fleet|team of|staff|employees|plumbers|electricians)\b/i,
    reason: 'claims its own crew or equipment'
  },
  {
    re: /\bwe\s+(will\s+)?(do|perform|install|repair|haul|pump|lift|complete)\s+(the|your)\s+(work|job|repair|install)/i,
    reason: 'claims to do the work'
  },
  {
    re: /\b(family[- ]owned|years in business|since (19|20)\d\d|award[- ]winning|5[- ]star|best in)\b/i,
    reason: 'makes an unprovable claim'
  },
  { re: /\bguaranteed (price|result|work|lowest)\b/i, reason: 'makes a guarantee' }
];

/** Returns why the text breaks the honesty rule, or null when it is fine. */
export function honestyProblem(text: string): string | null {
  for (const f of FORBIDDEN_CLAIMS) if (f.re.test(text)) return f.reason;
  return null;
}

const US_STATE = /^[A-Z]{2}$/;
const NO_STATES = new Set(['FL', 'OK']);

export const E164 = /^\+[1-9]\d{6,14}$/;

/** A clearly fake US number: 555-0100 to 555-0199 is reserved for fiction. */
export function isFakeUsNumber(e164: string): boolean {
  return /^\+1\d{3}55501\d\d$/.test(e164);
}

/** `+15555550123` becomes `(***) ***-0123`. The caller's number never shows in full in the UI. */
export function maskPhone(e164: string | null | undefined): string {
  if (!e164) return 'Unknown caller';
  const digits = e164.replace(/\D/g, '');
  if (digits.length < 4) return 'Unknown caller';
  return `(***) ***-${digits.slice(-4)}`;
}

const text = (max: number) => z.string().trim().min(1).max(max);

export const qualifyingQuestionSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{1,30}$/),
  question: text(200).refine((q) => !honestyProblem(q), 'honesty'),
  required: z.boolean().default(true)
});

/** Same fields the existing receptionist (SPEC-S4-A2) stores, plus the per-site extras. */
export const siteReceptionistSchema = z.strictObject({
  stack: z.enum(RECEPTIONIST_STACKS).default('pipecat'),
  enabled: z.boolean().default(false),
  greeting: text(300)
    .refine((g) => /referral/i.test(g), 'greeting_must_say_referral')
    .refine((g) => /\b(automated|assistant|ai)\b/i.test(g), 'greeting_must_say_automated')
    .refine((g) => !honestyProblem(g), 'honesty'),
  qualifyingQuestions: z.array(qualifyingQuestionSchema).min(2).max(8),
  transferToRenter: z.strictObject({
    enabled: z.boolean().default(false),
    /** Only used when the site has a renter. The renter's own line, never invented. */
    numberE164: z.string().regex(E164).nullable().default(null),
    /** Keywords that transfer at once. Empty uses the portal's default urgent list. */
    urgentKeywords: z.array(z.string().trim().toLowerCase().min(2).max(40)).max(20).default([])
  }),
  afterHours: z.strictObject({
    answerMode: z.enum(['after_hours_only', 'overflow', 'always']).default('always'),
    closedMessage: text(300).refine((m) => !honestyProblem(m), 'honesty')
  })
});
export type SiteReceptionist = z.output<typeof siteReceptionistSchema>;

export const renterSchema = z.strictObject({
  name: text(120),
  monthlyFeeCents: z.number().int().min(0).max(5_000_000)
});

export const leadSiteInputSchema = z.strictObject({
  serviceSlug: z.string().regex(/^[a-z0-9-]{2,60}$/),
  serviceLabel: text(80),
  town: text(80),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .regex(US_STATE)
    .refine((s) => !NO_STATES.has(s), 'unsupported_business_state'),
  /** The generator config this site is built from. */
  /** IANA zone the quiet-hours window is measured in. */
  timezone: z.string().refine(isValidTimeZone, 'invalid_timezone'),
  siteConfigPath: z.string().regex(/^rank-and-rent\/sites\/[a-z0-9-]{3,80}\.json$/),
  tracking: z.discriminatedUnion('status', [
    z.strictObject({
      status: z.literal('placeholder'),
      numberE164: z.string().regex(E164).nullable().default(null)
    }),
    z.strictObject({ status: z.literal('provisioned'), numberE164: z.string().regex(E164) })
  ]),
  renter: renterSchema.nullable().default(null),
  /** Estimate inputs for the proof report. Both are assumptions the owner can see. */
  avgJobValueCents: z.number().int().min(1000).max(50_000_000),
  assumedCloseRatePct: z.number().int().min(1).max(80).default(20),
  /** Origins the site form may post from. */
  allowedOrigins: z.array(z.string().max(200)).max(5).default([]),
  receptionist: siteReceptionistSchema
});
export type LeadSiteInput = z.input<typeof leadSiteInputSchema>;
export type LeadSiteConfig = z.output<typeof leadSiteInputSchema>;

export type ConfigProblem = { path: string; message: string };

/** Cross-field rules the object schema cannot say. Returns an empty list when the config is fine. */
export function crossChecks(
  c: LeadSiteConfig,
  opts: { allowRealNumbers?: boolean } = {}
): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  const num = c.tracking.numberE164;
  if (num && !opts.allowRealNumbers && !isFakeUsNumber(num))
    out.push({
      path: 'tracking.numberE164',
      message:
        'Only a reserved fake number (555-01xx) can be stored until Abdullah approves a real tracking number.'
    });
  if (c.receptionist.transferToRenter.enabled) {
    if (!c.renter)
      out.push({
        path: 'receptionist.transferToRenter',
        message: 'Transfer to renter needs a renter.'
      });
    if (!c.receptionist.transferToRenter.numberE164)
      out.push({
        path: 'receptionist.transferToRenter.numberE164',
        message: 'Transfer needs the renter line.'
      });
  }
  for (const o of c.allowedOrigins) {
    try {
      const u = new URL(o);
      if (u.origin !== o || (u.protocol !== 'https:' && u.hostname !== 'localhost'))
        out.push({ path: 'allowedOrigins', message: `${o} must be a bare https origin.` });
    } catch {
      out.push({ path: 'allowedOrigins', message: `${o} is not a URL.` });
    }
  }
  return out;
}

/** Parse and cross-check in one call. Used by the service, the seed and the tests. */
export function parseLeadSite(
  input: unknown,
  opts: { allowRealNumbers?: boolean } = {}
): { ok: true; value: LeadSiteConfig } | { ok: false; problems: ConfigProblem[] } {
  const r = leadSiteInputSchema.safeParse(input);
  if (!r.success)
    return {
      ok: false,
      problems: r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    };
  const problems = crossChecks(r.data, opts);
  return problems.length ? { ok: false, problems } : { ok: true, value: r.data };
}
