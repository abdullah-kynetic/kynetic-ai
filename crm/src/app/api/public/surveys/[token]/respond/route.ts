import { getDb } from '@/server/db/client';
import { clientIp } from '@/server/security/with-api';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { respondToSurvey, surveysPublicEnabled } from '@/server/surveys';

// SPEC-5-04 section 5. JSON twin of the survey page. A second call returns the same thank-you (200).
export const dynamic = 'force-dynamic';
const MAX_BYTES = 8_000;

const json = (status: number, body: unknown) =>
  Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
  });

export async function POST(request: Request, ctx: { params: Promise<{ token: string }> }) {
  if (!surveysPublicEnabled())
    return json(503, { ok: false, error: { code: 'UNAVAILABLE', message: 'Surveys are paused.' } });
  const { token } = await ctx.params;
  const ip = clientIp(request);
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.surveySubmitIp, ip);
  if (!limit.allowed) return json(429, { ok: false, error: { code: 'RATE_LIMITED' } });
  const raw = await request.text();
  if (raw.length > MAX_BYTES) return json(413, { ok: false, error: { code: 'PAYLOAD_TOO_LARGE' } });
  let body: unknown = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // falls through to invalid
  }
  const result = await respondToSurvey(token, body, ip);
  if (result.status === 'invalid')
    return json(400, { ok: false, error: { code: 'VALIDATION_FAILED', message: result.message } });
  if (result.status === 'gone')
    return json(404, {
      ok: false,
      error: { code: 'NOT_FOUND', message: 'This link has a problem.' }
    });
  return json(200, {
    ok: true,
    data: { thankYou: result.thankYouText, reviewUrl: result.reviewUrl }
  });
}
