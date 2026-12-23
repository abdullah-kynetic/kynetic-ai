import { createHash, randomUUID } from 'node:crypto';
import type { Db } from '../db/client';
import { getDb } from '../db/client';
import { quoteCalculatorLeads } from '../db/schema';
import { AppError, RateLimitedError } from '../errors';
import { cleanPageUrl } from '../forms/submit';
import { ingestLead, leadPayloadSchema } from '../leads';
import { consumeRateLimit, RATE_LIMITS } from '../security/rate-limit';
import { withTenant } from '../tenancy';
import { computeEstimate, EstimateInputError, formatDollars, type Estimate } from './config';
import {
  loadPublicCalculator,
  quoteCalculatorPublicEnabled,
  readCalcToken,
  type PublicCalculator
} from './public';

// SPEC-S4-A5. Estimate (stores nothing) and lead (stores one row and enters the one intake path).
// Nothing here sends a message, and no consent is recorded: the page asks for none.

export class QuoteCalculatorPausedError extends Error {
  constructor() {
    super('The quote calculator is paused');
  }
}

type Where = { tenantSlug: string; slug: string };
const IP_OK = /^[0-9a-f:.]+$/i;

function isUnique(e: unknown): boolean {
  const c = e as { code?: string; cause?: { code?: string } } | null;
  return c?.code === '23505' || c?.cause?.code === '23505';
}

async function guard(where: Where, ip: string, db: Db, now: Date, limit: 'view' | 'submit') {
  if (!quoteCalculatorPublicEnabled()) throw new QuoteCalculatorPausedError();
  const rule = limit === 'view' ? RATE_LIMITS.quoteCalcViewIp : RATE_LIMITS.quoteCalcSubmitIp;
  const rl = await consumeRateLimit(db, rule, ip, now);
  if (!rl.allowed) throw new RateLimitedError(rl.retryAfterSeconds);
  const calc = await loadPublicCalculator(where, { db });
  if (!calc) throw new AppError('NOT_FOUND');
  return calc;
}

export type EstimateRequest = Where & {
  projectType: string;
  size?: number | string;
  finish: string;
  ip: string;
};
export type EstimateResult = {
  estimate: Estimate;
  range: string;
  disclaimer: string;
};

export async function estimateFor(
  input: EstimateRequest,
  opts: { db?: Db; now?: Date } = {}
): Promise<EstimateResult & { calculator: PublicCalculator }> {
  const db = opts.db ?? getDb();
  const calculator = await guard(input, input.ip, db, opts.now ?? new Date(), 'view');
  try {
    const estimate = computeEstimate(calculator.config, input);
    return {
      calculator,
      estimate,
      range: `${formatDollars(estimate.low)} to ${formatDollars(estimate.high)}`,
      disclaimer: calculator.disclaimer
    };
  } catch (e) {
    if (e instanceof EstimateInputError)
      throw new AppError('VALIDATION_FAILED', { fieldErrors: e.fieldErrors });
    throw e;
  }
}

export type LeadRequest = EstimateRequest & {
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  message?: string;
  honeypot?: string;
  renderToken?: string;
  idempotencyKey?: string;
  userAgent?: string;
  pageUrl?: string;
};
export type LeadResult = {
  status: 'accepted' | 'duplicate';
  successMessage: string;
  range: string;
};

const blank = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);

export async function submitCalculatorLead(
  input: LeadRequest,
  opts: { db?: Db; now?: Date } = {}
): Promise<LeadResult> {
  const db = opts.db ?? getDb();
  const now = opts.now ?? new Date();
  const calc = await guard(input, input.ip, db, now, 'submit');

  // Spam defence first. A bot learns nothing: these look like success and store nothing.
  const renderedAt = readCalcToken(calc.calculatorId, input.renderToken, now);
  if (!renderedAt)
    throw new AppError('VALIDATION_FAILED', {
      message: 'Please reload the page and try again.',
      fieldErrors: { _t: ['stale_token'] }
    });
  let estimate: Estimate;
  try {
    // A client-sent estimate is never read; it is computed here from the inputs.
    estimate = computeEstimate(calc.config, input);
  } catch (e) {
    if (e instanceof EstimateInputError)
      throw new AppError('VALIDATION_FAILED', { fieldErrors: e.fieldErrors });
    throw e;
  }
  const range = `${formatDollars(estimate.low)} to ${formatDollars(estimate.high)}`;
  const ok: LeadResult = {
    status: 'accepted',
    successMessage: calc.successMessage,
    range
  };
  if (input.honeypot) return ok;
  if (now.getTime() - renderedAt.getTime() < 2000) return ok;

  const type = calc.config.projectTypes.find((p) => p.key === estimate.projectType)!;
  const finish = calc.config.finishLevels.find((f) => f.key === estimate.finish)!;
  const submissionId = randomUUID();
  const sizeText = type.unit === 'flat' ? '' : `, ${estimate.size} ${type.unitLabel ?? type.unit}`;
  const lead = {
    externalId: submissionId,
    source: `calc-${calc.slug}`.slice(0, 40).replace(/-+$/, ''),
    firstName: blank(input.firstName),
    lastName: blank(input.lastName),
    phone: blank(input.phone),
    email: blank(input.email),
    projectType: type.label,
    budget: `Calculator estimate ${range}`,
    message: [
      `Instant calculator: ${type.label}${sizeText}, ${finish.label} finish. Estimate shown ${range}.`,
      blank(input.message)
    ]
      .filter(Boolean)
      .join(' ')
  };
  if (!lead.phone && !lead.email)
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { _contact: ['phone_or_email_required'] }
    });
  const parsed = leadPayloadSchema.safeParse(lead);
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const i of parsed.error.issues)
      (fieldErrors[String(i.path[0] ?? '_form')] ??= []).push('invalid');
    throw new AppError('VALIDATION_FAILED', { fieldErrors });
  }

  const given = input.idempotencyKey;
  if (given !== undefined && (given.length < 8 || given.length > 128))
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { idempotencyKey: ['length'] }
    });
  const key =
    given ??
    createHash('sha256')
      .update(
        `${calc.calculatorId}|${input.ip}|${JSON.stringify(estimate)}|${lead.phone ?? ''}|${lead.email ?? ''}|${Math.floor(now.getTime() / 600_000)}`
      )
      .digest('hex');
  try {
    await withTenant(
      { tenantId: calc.tenantId, role: 'system' },
      async (tx) => {
        await tx.insert(quoteCalculatorLeads).values({
          id: submissionId,
          tenantId: calc.tenantId,
          calculatorId: calc.calculatorId,
          idempotencyKey: key,
          inputs: {
            projectType: estimate.projectType,
            finish: estimate.finish,
            size: estimate.size,
            pageUrl: cleanPageUrl(input.pageUrl) ?? null
          },
          estimateLow: estimate.low,
          estimateHigh: estimate.high,
          ip: IP_OK.test(input.ip) ? input.ip : null,
          userAgent: input.userAgent?.slice(0, 300),
          createdAt: now.toISOString()
        });
      },
      { db }
    );
  } catch (e) {
    if (isUnique(e)) return { ...ok, status: 'duplicate' };
    throw e;
  }
  await ingestLead(calc.tenantId, parsed.data, { db });
  return ok;
}
