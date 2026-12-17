import { shell } from '@/lib/public-surface/html';
import { getDb } from '@/server/db/client';
import {
  formsPublicEnabled,
  frameAncestorsFor,
  issueRenderToken,
  loadPublicForm,
  uploadsEnabled
} from '@/server/forms';
import { renderForm } from '@/server/public-render/form';
import { htmlResponse } from '@/server/public-render/respond';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';
import { esc } from '@/lib/public-surface/html';

// SPEC-5-01 hosted form page. Unknown, draft, archived and module-off forms return the same 404.
export const dynamic = 'force-dynamic';

const missing = (status: number) =>
  htmlResponse(
    shell({
      title: 'Form not found',
      noindex: true,
      body: '<main><h1>Form not found</h1><p>This form is not available.</p></main>'
    }),
    'form',
    { status }
  );

export async function GET(
  request: Request,
  ctx: { params: Promise<{ tenantSlug: string; formSlug: string }> }
) {
  if (!formsPublicEnabled()) return missing(503);
  const { tenantSlug, formSlug } = await ctx.params;
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.formViewIp, clientIp(request));
  if (!limit.allowed) return missing(429);
  const form = await loadPublicForm({ tenantSlug, formSlug });
  if (!form) return missing(404);
  const url = new URL(request.url);
  const body =
    `<main><h1>${esc(form.name)}</h1>` +
    renderForm(form, {
      action: `/f/${tenantSlug}/${formSlug}/submit`,
      renderToken: issueRenderToken(form.formId),
      pageUrl: `${url.origin}${url.pathname}`,
      uploads: uploadsEnabled()
    }) +
    `</main>`;
  // SPEC-5-01-A10: only the sites the owner listed may frame this page.
  return htmlResponse(shell({ title: form.name, noindex: true, body }), 'form', {
    frameAncestors: frameAncestorsFor(form.allowedEmbedOrigins)
  });
}
