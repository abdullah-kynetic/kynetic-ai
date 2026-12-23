import { z } from 'zod';
import { errorResponse } from '@/server/errors';
import { QuoteCalculatorPausedError, submitCalculatorLead } from '@/server/quote-calculator';
import { clientIp } from '@/server/security/with-api';
import { parseInput } from '@/server/validation';

// SPEC-S4-A5 JSON lead. No estimate field is accepted: the server computes it from the inputs.
export const dynamic = 'force-dynamic';

const body = z.strictObject({
  projectType: z.string().max(40),
  size: z.union([z.number(), z.string().max(20)]).optional(),
  finish: z.string().max(40),
  firstName: z.string().max(100).optional(),
  lastName: z.string().max(100).optional(),
  phone: z.string().max(40).optional(),
  email: z.string().max(200).optional(),
  message: z.string().max(2000).optional(),
  _hp: z.string().max(200).optional(),
  _t: z.string().max(200).optional(),
  pageUrl: z.string().max(2000).optional()
});

export async function POST(
  request: Request,
  ctx: { params: Promise<{ tenantSlug: string; slug: string }> }
) {
  try {
    const where = await ctx.params;
    if (Number(request.headers.get('content-length') ?? 0) > 16_000)
      return Response.json(
        {
          ok: false,
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'Too large.' }
        },
        { status: 413 }
      );
    const { _hp, _t, ...input } = parseInput(body, await request.json().catch(() => null));
    const r = await submitCalculatorLead({
      ...where,
      ...input,
      honeypot: _hp,
      renderToken: _t,
      idempotencyKey: request.headers.get('idempotency-key') ?? undefined,
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined
    });
    return Response.json({
      ok: true,
      data: { status: r.status, message: r.successMessage, range: r.range }
    });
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
