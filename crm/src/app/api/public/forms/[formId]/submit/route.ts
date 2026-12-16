import { errorResponse } from '@/server/errors';
import { FormsPausedError, submitForm } from '@/server/forms';
import { clientIp } from '@/server/security/with-api';

// SPEC-5-03. No HMAC: a browser cannot hold a secret. Abuse controls live in submitForm.
export const dynamic = 'force-dynamic';

const MAX_BYTES = 16_000;

export async function POST(request: Request, ctx: { params: Promise<{ formId: string }> }) {
  try {
    const { formId } = await ctx.params;
    if (Number(request.headers.get('content-length') ?? 0) > MAX_BYTES)
      return Response.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } }, { status: 413 });
    const raw = await request.text();
    if (raw.length > MAX_BYTES)
      return Response.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } }, { status: 413 });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
    } catch {
      body = {};
    }
    const result = await submitForm({
      formId,
      values: (body.values as Record<string, unknown>) ?? {},
      consent: (body.consent as Record<string, boolean>) ?? {},
      attribution: body.attribution as Record<string, unknown> | undefined,
      honeypot: typeof body._hp === 'string' ? body._hp : undefined,
      renderToken: typeof body._t === 'string' ? body._t : undefined,
      clientSubmissionId:
        typeof body.clientSubmissionId === 'string' ? body.clientSubmissionId : undefined,
      idempotencyKey: request.headers.get('idempotency-key') ?? undefined,
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
      pageUrl: typeof body.pageUrl === 'string' ? body.pageUrl : undefined
    });
    return Response.json({
      ok: true,
      data: {
        status: result.status,
        redirectUrl: result.redirectUrl,
        message: result.successMessage
      }
    });
  } catch (e) {
    if (e instanceof FormsPausedError)
      return Response.json(
        {
          ok: false,
          error: { code: 'UNAVAILABLE', message: 'This form is not accepting responses right now.' }
        },
        { status: 503 }
      );
    return errorResponse(e);
  }
}
