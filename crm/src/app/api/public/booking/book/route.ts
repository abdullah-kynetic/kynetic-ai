import { AppError, errorResponse } from '@/server/errors';
import { publicBookingEnabled, submitBooking } from '@/server/booking-public';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-2-02. The origin check runs in proxy.ts for every state-changing request. A body over 20 kB is refused.
export async function POST(request: Request) {
  try {
    if (!publicBookingEnabled()) throw new AppError('NOT_FOUND');
    const text = await request.text();
    if (text.length > 20_000) throw new AppError('VALIDATION_FAILED');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new AppError('VALIDATION_FAILED');
    }
    const result = await submitBooking(body, {
      ip: clientIp(request),
      userAgent: request.headers.get('user-agent') ?? ''
    });
    const status = result.ok ? 200 : result.status === 'slot_taken' ? 409 : 422;
    return Response.json(result, { status, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    return errorResponse(e);
  }
}
