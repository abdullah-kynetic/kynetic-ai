import { shell, esc, safeHref } from '@/lib/public-surface/html';
import { AppError, RateLimitedError } from '@/server/errors';
import {
  FormsPausedError,
  frameAncestorsFor,
  issueRenderToken,
  loadPublicForm,
  submitForm
} from '@/server/forms';
import { postedToValues, renderForm } from '@/server/public-render/form';
import { htmlResponse } from '@/server/public-render/respond';
import { clientIp } from '@/server/security/with-api';

// SPEC-5-07-A4: the form works without JavaScript. This route takes the native form post, hands it to
// submitForm (the one place that checks spam, values and consent) and answers with a page.
export const dynamic = 'force-dynamic';

const page = (title: string, body: string, status = 200, frameAncestors?: string) =>
  htmlResponse(shell({ title, noindex: true, body: `<main>${body}</main>` }), 'form', {
    status,
    frameAncestors
  });

export async function POST(
  request: Request,
  ctx: { params: Promise<{ tenantSlug: string; formSlug: string }> }
) {
  const { tenantSlug, formSlug } = await ctx.params;
  const form = await loadPublicForm({ tenantSlug, formSlug });
  if (!form)
    return page('Form not found', '<h1>Form not found</h1><p>This form is not available.</p>', 404);
  const frame = frameAncestorsFor(form.allowedEmbedOrigins);
  const data = await request.formData().catch(() => null);
  if (!data)
    return page(
      'Check your answers',
      '<h1>Check your answers</h1><p>We could not read that. Please go back and try again.</p>',
      400,
      frame
    );
  const { values, consent } = postedToValues(form.definition, data);
  const pageUrl = typeof data.get('pageUrl') === 'string' ? String(data.get('pageUrl')) : undefined;
  try {
    const r = await submitForm({
      formId: form.formId,
      values,
      consent,
      honeypot: String(data.get('_hp') ?? '') || undefined,
      renderToken: String(data.get('_t') ?? ''),
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? undefined,
      pageUrl,
      attribution: pageUrl ? { landingUrl: pageUrl } : undefined
    });
    const next = r.redirectUrl
      ? `<p><a class="btn" href="${esc(safeHref(r.redirectUrl))}">Continue</a></p>`
      : '';
    return page(
      'Thank you',
      `<h1>Thank you</h1><p>${esc(r.successMessage)}</p>${next}`,
      200,
      frame
    );
  } catch (e) {
    if (e instanceof FormsPausedError)
      return page(
        'Form paused',
        '<h1>This form is paused</h1><p>Please try again later or call us.</p>',
        503,
        frame
      );
    if (e instanceof RateLimitedError)
      return page(
        'Slow down',
        '<h1>Too many tries</h1><p>Please wait a minute and try again.</p>',
        429,
        frame
      );
    if (e instanceof AppError && e.code === 'VALIDATION_FAILED') {
      const errors = (e.fieldErrors ?? {}) as Record<string, string[]>;
      const ticked = consent;
      const shown = shell({
        title: `Check your answers | ${form.name}`,
        noindex: true,
        body:
          `<main><h1>${esc(form.name)}</h1>` +
          renderForm(form, {
            action: `/f/${tenantSlug}/${formSlug}/submit`,
            renderToken: issueRenderToken(form.formId),
            pageUrl: pageUrl ?? '',
            state: { values, ticked, errors }
          }) +
          `</main>`
      });
      return htmlResponse(shown, 'form', {
        status: 422,
        frameAncestors: frame
      });
    }
    throw e;
  }
}
