import { getDb } from '@/server/db/client';
import { loadPublicPage, pagesPublicEnabled, renderPublicPage } from '@/server/pages';
import { shell } from '@/lib/public-surface/html';
import { htmlResponse } from '@/server/public-render/respond';
import { clientIp } from '@/server/security/with-api';
import { consumeRateLimit, RATE_LIMITS } from '@/server/security/rate-limit';

// SPEC-5-05 landing page. Unpublished, missing, suspended and module-off pages all return the same 404.
export const dynamic = 'force-dynamic';

const missing = (status: number) =>
  htmlResponse(
    shell({
      title: 'Page not found',
      noindex: true,
      body: '<main><h1>Page not found</h1><p>This page is not available.</p></main>'
    }),
    'page',
    { status }
  );

export async function GET(
  request: Request,
  ctx: { params: Promise<{ tenantSlug: string; pageSlug: string }> }
) {
  if (!pagesPublicEnabled()) return missing(503);
  const { tenantSlug, pageSlug } = await ctx.params;
  const limit = await consumeRateLimit(getDb(), RATE_LIMITS.pageViewIp, clientIp(request));
  if (!limit.allowed) return missing(429);
  const page = await loadPublicPage(tenantSlug, pageSlug);
  if (!page) return missing(404);
  const out = renderPublicPage(page, page.forms, page.bookingAvailable);
  return htmlResponse(out, 'page', {
    // Forms carry a render token, so the HTML is not shared-cacheable when the page has one.
    cache: page.forms.size ? 'no-store' : 'public, s-maxage=300, stale-while-revalidate=86400'
  });
}
