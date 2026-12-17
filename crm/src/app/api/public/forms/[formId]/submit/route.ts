import { errorResponse } from '@/server/errors';
import {
  FormsPausedError,
  parseSubmitBody,
  submitForm,
  SUBMIT_BODY_MAX_BYTES
} from '@/server/forms';
import { clientIp } from '@/server/security/with-api';

// SPEC-5-03. No HMAC: a browser cannot hold a secret. Abuse controls live in submitForm. The body is
// JSON only; anything else is 415. Size, depth and unknown keys are checked before submitForm runs.
export const dynamic = 'force-dynamic';

const tooLarge = () =>
  Response.json(
    {
      ok: false,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'This form is too large to send.'
      }
    },
    { status: 413 }
  );

async function readCapped(request: Request): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > SUBMIT_BODY_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function POST(request: Request, ctx: { params: Promise<{ formId: string }> }) {
  try {
    const { formId } = await ctx.params;
    const type = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json')
      return Response.json(
        {
          ok: false,
          error: {
            code: 'VALIDATION_FAILED',
            message: 'Send the form as JSON.'
          }
        },
        { status: 415 }
      );
    if (Number(request.headers.get('content-length') ?? 0) > SUBMIT_BODY_MAX_BYTES)
      return tooLarge();
    const raw = await readCapped(request);
    if (raw === null) return tooLarge();
    const body = parseSubmitBody(raw);
    const result = await submitForm({
      formId,
      values: body.values,
      consent: body.consent ?? {},
      attribution: body.attribution,
      honeypot: body._hp,
      renderToken: body._t,
      clientSubmissionId: body.clientSubmissionId,
      idempotencyKey: request.headers.get('idempotency-key') ?? undefined,
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
      pageUrl: body.pageUrl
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
          error: {
            code: 'UNAVAILABLE',
            message: 'This form is not accepting responses right now.'
          }
        },
        { status: 503 }
      );
    return errorResponse(e);
  }
}
