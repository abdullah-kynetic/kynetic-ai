import { z } from 'zod';

// SPEC-S4-A5. Pure: the calculator settings and the estimate rule. No prices ship with the system; the
// owner types every number. The server recomputes every estimate and never reads one from the browser.

export const DEFAULT_DISCLAIMER =
  'Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.';

const key = z.string().regex(/^[a-z0-9_-]{1,40}$/);
const label = z.string().trim().min(1).max(80);
const dollars = z.number().int().min(0).max(10_000_000);

export const projectTypeSchema = z
  .strictObject({
    key,
    label,
    unit: z.enum(['sqft', 'each', 'flat']),
    unitLabel: z.string().trim().min(1).max(30).optional(),
    lowPerUnit: dollars,
    highPerUnit: dollars,
    minTotal: dollars.default(0),
    minSize: z.number().min(1).max(1_000_000).default(1),
    maxSize: z.number().min(1).max(1_000_000).default(100_000)
  })
  .refine((p) => p.highPerUnit >= p.lowPerUnit, {
    path: ['highPerUnit'],
    message: 'high_below_low'
  })
  .refine((p) => p.maxSize >= p.minSize, {
    path: ['maxSize'],
    message: 'max_below_min'
  });

export const finishLevelSchema = z.strictObject({
  key,
  label,
  /** 1 = the base range. Between 0.5 and 5. */
  multiplier: z.number().min(0.5).max(5)
});

export const calculatorConfigSchema = z
  .strictObject({
    headline: z.string().trim().min(1).max(120).default('Get an instant estimate'),
    projectTypes: z.array(projectTypeSchema).min(1).max(12),
    finishLevels: z.array(finishLevelSchema).min(1).max(5),
    rounding: z.union([z.literal(10), z.literal(50), z.literal(100), z.literal(500)]).default(100)
  })
  .refine((c) => new Set(c.projectTypes.map((p) => p.key)).size === c.projectTypes.length, {
    path: ['projectTypes'],
    message: 'duplicate_key'
  })
  .refine((c) => new Set(c.finishLevels.map((f) => f.key)).size === c.finishLevels.length, {
    path: ['finishLevels'],
    message: 'duplicate_key'
  });
export type CalculatorConfig = z.infer<typeof calculatorConfigSchema>;

/** The saved wording must keep the not-a-guarantee text. */
export const disclaimerSchema = z
  .string()
  .trim()
  .min(20)
  .max(500)
  .refine((v) => /not a guarantee/i.test(v), {
    message: 'must_say_not_a_guarantee'
  });

export type EstimateInput = {
  projectType: string;
  size?: number | string;
  finish: string;
};
export type Estimate = {
  low: number;
  high: number;
  projectType: string;
  finish: string;
  size: number;
};

export class EstimateInputError extends Error {
  constructor(readonly fieldErrors: Record<string, string[]>) {
    super('Estimate input refused');
  }
}

const roundTo = (n: number, step: number) => Math.round(n / step) * step;

/** Low and high in whole dollars. Throws EstimateInputError with field codes for bad input. */
export function computeEstimate(config: CalculatorConfig, input: EstimateInput): Estimate {
  const errors: Record<string, string[]> = {};
  const type = config.projectTypes.find((p) => p.key === input.projectType);
  const finish = config.finishLevels.find((f) => f.key === input.finish);
  if (!type) errors.projectType = ['invalid_option'];
  if (!finish) errors.finish = ['invalid_option'];
  let size = 1;
  if (type && type.unit !== 'flat') {
    const raw = typeof input.size === 'string' ? input.size.trim() : input.size;
    const n = raw === undefined || raw === '' ? NaN : Number(raw);
    if (!Number.isFinite(n)) errors.size = ['invalid'];
    else if (n < type.minSize || n > type.maxSize) errors.size = ['out_of_range'];
    else size = n;
  }
  if (Object.keys(errors).length || !type || !finish) throw new EstimateInputError(errors);
  const m = finish.multiplier;
  const units = type.unit === 'flat' ? 1 : size;
  const low = roundTo(Math.max(type.minTotal, units * type.lowPerUnit * m), config.rounding);
  const high = Math.max(
    low,
    roundTo(Math.max(type.minTotal, units * type.highPerUnit * m), config.rounding)
  );
  return {
    low,
    high,
    projectType: type.key,
    finish: finish.key,
    size: type.unit === 'flat' ? 0 : size
  };
}

export const formatDollars = (n: number) => `$${n.toLocaleString('en-US')}`;
