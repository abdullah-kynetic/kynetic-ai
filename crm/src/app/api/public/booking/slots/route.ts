import { getDb } from '@/server/db/client';
import { AppError, errorResponse, RateLimitedError } from '@/server/errors';
import { loadPublicPage, publicSlots, SLOTS_IP_RULE } from '@/server/booking-public';
import { consumeRateLimit } from '@/server/security/rate-limit';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-2-02. Open start times for one public service, at most 14 days. Same 404 for every miss.
const MAX_DAYS = 14;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const t = url.searchParams.get('t') ?? undefined;
    const host = t ? undefined : (request.headers.get('host') ?? undefined);
    const page = await loadPublicPage({
      slug: t,
      host,
      closeToken: url.searchParams.get('l') ?? undefined
    });
    if (!page) throw new AppError('NOT_FOUND');
    const hit = await consumeRateLimit(
      getDb(),
      SLOTS_IP_RULE,
      `${page.tenantId}:${clientIp(request)}`
    );
    if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
    const from = new Date(url.searchParams.get('from') ?? '');
    const to = new Date(url.searchParams.get('to') ?? '');
    const service = url.searchParams.get('service') ?? '';
    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      !(from < to) ||
      to.getTime() - from.getTime() > MAX_DAYS * 86_400_000
    )
      throw new AppError('VALIDATION_FAILED', { fieldErrors: { range: ['invalid'] } });
    return Response.json(
      { slots: await publicSlots(page, service, from, to) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (e) {
    return errorResponse(e);
  }
}
