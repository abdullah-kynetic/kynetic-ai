import { clientIp } from '@/server/security/with-api';
import { getDb } from '@/server/db/client';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { loadPublicSurvey, respondToSurvey, surveysPublicEnabled } from '@/server/surveys';
import { htmlResponse } from '@/server/public-render/respond';
import {
  renderSurvey,
  renderSurveyNeutral,
  renderSurveyThanks
} from '@/server/public-render/survey';

// SPEC-5-04 survey page. GET shows the questions; a native POST (no script needed) records the answers.
// Unknown, expired, used, suspended and module-off links all return the same neutral page.
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ token: string }> };

const neutral = (status: number) => htmlResponse(renderSurveyNeutral(), 'survey', { status });
const paused = () =>
  htmlResponse(renderSurveyNeutral(), 'survey', { status: 503, cache: 'no-store' });

export async function GET(request: Request, ctx: Ctx) {
  if (!surveysPublicEnabled()) return paused();
  const { token } = await ctx.params;
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.surveyViewIp, clientIp(request));
  if (!limit.allowed) return htmlResponse(renderSurveyNeutral(), 'survey', { status: 429 });
  const survey = await loadPublicSurvey(token);
  if (!survey) return neutral(404);
  return htmlResponse(renderSurvey(survey, token), 'survey');
}

export async function POST(request: Request, ctx: Ctx) {
  if (!surveysPublicEnabled()) return paused();
  const { token } = await ctx.params;
  const ip = clientIp(request);
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.surveySubmitIp, ip);
  if (!limit.allowed) return htmlResponse(renderSurveyNeutral(), 'survey', { status: 429 });
  const survey = await loadPublicSurvey(token);
  const data = await request.formData().catch(() => null);
  if (!data) return neutral(400);
  const answers = (survey?.questions ?? [])
    .map((q) => ({ key: q.key, value: String(data.get(q.key) ?? '') }))
    .filter((a) => a.value !== '');
  if (survey) {
    const missing: Record<string, string> = {};
    for (const q of survey.questions)
      if (q.required && !answers.some((a) => a.key === q.key))
        missing[q.key] = 'Please answer this question.';
    if (Object.keys(missing).length)
      return htmlResponse(renderSurvey(survey, token, missing), 'survey', { status: 422 });
  }
  const result = await respondToSurvey(token, { answers }, ip);
  if (result.status === 'recorded' || result.status === 'duplicate')
    return htmlResponse(renderSurveyThanks(result.thankYouText, result.reviewUrl), 'survey');
  if (result.status === 'invalid' && survey)
    return htmlResponse(
      renderSurvey(survey, token, { _: 'Please check your answers.' }),
      'survey',
      {
        status: 422
      }
    );
  return neutral(404);
}
