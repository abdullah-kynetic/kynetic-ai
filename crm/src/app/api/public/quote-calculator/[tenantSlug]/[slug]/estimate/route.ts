import { z } from 'zod';
import { errorResponse } from '@/server/errors';
import { QuoteCalculatorPausedError, estimateFor, issueCalcToken } from '@/server/quote-calculator';
import { clientIp } from '@/server/security/with-api';
import { parseInput } from '@/server/validation';

// SPEC-S4-A5 JSON estimate. Stores nothing. The browser sends inputs only; the range is computed here.
export const dynamic = 'force-dynamic';

const body = z.strictObject({
  projectType: z.string().max(40),
  size: z.union([z.number(), z.string().max(20)]).optional(),
  finish: z.string().max(40)
});

export async function POST(
  request: Request,
  ctx: { params: Promise<{ tenantSlug: string; slug: string }> }
) {
  try {
    const where = await ctx.params;
    if (Number(request.headers.get('content-length') ?? 0) > 4000)
      return Response.json(
        {
          ok: false,
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'Too large.' }
        },
        { status: 413 }
      );
    const input = parseInput(body, await request.json().catch(() => null));
    const r = await estimateFor({ ...where, ...input, ip: clientIp(request) });
    return Response.json(
      {
        ok: true,
        data: {
          token: issueCalcToken(r.calculator.calculatorId),
          low: r.estimate.low,
          high: r.estimate.high,
          range: r.range,
          disclaimer: r.disclaimer
        }
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    if (e instanceof QuoteCalculatorPausedError)
      return Response.json(
        {
          ok: false,
          error: {
            code: 'UNAVAILABLE',
            message: 'This calculator is not available right now.'
          }
        },
        { status: 503 }
      );
    return errorResponse(e);
  }
}
