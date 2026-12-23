import { shell } from '@/lib/public-surface/html';
import { frameAncestorsFor } from '@/server/forms/builder';
import { AppError, RateLimitedError } from '@/server/errors';
import {
  estimateFor,
  issueCalcToken,
  loadPublicCalculator,
  QuoteCalculatorPausedError,
  quoteCalculatorPublicEnabled,
  submitCalculatorLead
} from '@/server/quote-calculator';
import { clientIp } from '@/server/security/with-api';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { getDb } from '@/server/db/client';
import {
  renderCalculatorInputs,
  renderCalculatorResult,
  renderCalculatorThanks
} from './quote-calculator';
import { htmlResponse } from './respond';

// SPEC-S4-A5 hosted pages. Unknown, draft, archived and module-off calculators return the same 404.

export type Params = { tenantSlug: string; slug: string };
const base = (p: Params) =>
  `/calc/${encodeURIComponent(p.tenantSlug)}/${encodeURIComponent(p.slug)}`;
const MAX_BODY = 16_000;

const notFound = (status: number) =>
  htmlResponse(
    shell({
      title: 'Calculator not found',
      noindex: true,
      body: '<main><h1>Calculator not found</h1><p>This calculator is not available.</p></main>'
    }),
    'form',
    { status }
  );

async function readFields(request: Request): Promise<Record<string, string> | null> {
  const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') return null;
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  return Object.fromEntries(new URLSearchParams(text));
}

function page(title: string, body: string, origins: string[], status = 200) {
  return htmlResponse(shell({ title, noindex: true, body: `<main>${body}</main>` }), 'form', {
    status,
    frameAncestors: frameAncestorsFor(origins)
  });
}

function mapError(e: unknown): Response | null {
  if (e instanceof QuoteCalculatorPausedError) return notFound(503);
  if (e instanceof RateLimitedError) return notFound(429);
  if (e instanceof AppError && e.code === 'NOT_FOUND') return notFound(404);
  return null;
}

export async function getCalculatorPage(request: Request, p: Params) {
  if (!quoteCalculatorPublicEnabled()) return notFound(503);
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.quoteCalcViewIp, clientIp(request));
  if (!limit.allowed) return notFound(429);
  const calc = await loadPublicCalculator(p);
  if (!calc) return notFound(404);
  return page(
    calc.name,
    renderCalculatorInputs(calc, `${base(p)}/estimate`),
    calc.allowedEmbedOrigins
  );
}

export async function postEstimatePage(request: Request, p: Params) {
  const f = await readFields(request);
  if (!f) return notFound(400);
  try {
    const r = await estimateFor({
      ...p,
      projectType: f.projectType ?? '',
      size: f.size,
      finish: f.finish ?? '',
      ip: clientIp(request)
    });
    return page(
      r.calculator.name,
      renderCalculatorResult(
        r.calculator,
        r.estimate,
        `${base(p)}/lead`,
        issueCalcToken(r.calculator.calculatorId)
      ),
      r.calculator.allowedEmbedOrigins
    );
  } catch (e) {
    const m = mapError(e);
    if (m) return m;
    if (e instanceof AppError && e.code === 'VALIDATION_FAILED') {
      const calc = await loadPublicCalculator(p);
      if (!calc) return notFound(404);
      return page(
        calc.name,
        renderCalculatorInputs(calc, `${base(p)}/estimate`, {
          projectType: f.projectType,
          size: f.size,
          finish: f.finish,
          errors: e.fieldErrors
        }),
        calc.allowedEmbedOrigins,
        400
      );
    }
    throw e;
  }
}

export async function postLeadPage(request: Request, p: Params) {
  const f = await readFields(request);
  if (!f) return notFound(400);
  try {
    const r = await submitCalculatorLead({
      ...p,
      projectType: f.projectType ?? '',
      size: f.size,
      finish: f.finish ?? '',
      firstName: f.firstName,
      phone: f.phone,
      email: f.email,
      honeypot: f._hp,
      renderToken: f._t,
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
      pageUrl: request.headers.get('referer') ?? undefined
    });
    const calc = await loadPublicCalculator(p);
    if (!calc) return notFound(404);
    return page(calc.name, renderCalculatorThanks(calc, r.range), calc.allowedEmbedOrigins);
  } catch (e) {
    const m = mapError(e);
    if (m) return m;
    if (e instanceof AppError && e.code === 'VALIDATION_FAILED') {
      const fieldErrors = e.fieldErrors;
      try {
        const r = await estimateFor({
          ...p,
          projectType: f.projectType ?? '',
          size: f.size,
          finish: f.finish ?? '',
          ip: clientIp(request)
        });
        return page(
          r.calculator.name,
          renderCalculatorResult(
            r.calculator,
            r.estimate,
            `${base(p)}/lead`,
            issueCalcToken(r.calculator.calculatorId),
            {
              values: f,
              errors: fieldErrors
            }
          ),
          r.calculator.allowedEmbedOrigins,
          400
        );
      } catch {
        return notFound(400);
      }
    }
    throw e;
  }
}
