import { NextResponse } from 'next/server';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth/authenticate';
import { errorResponse } from '@/server/errors';
import { parseSearchParams } from '@/server/validation';
import {
  availabilityInputSchema,
  listAvailableSlots,
  listServiceSlots,
  slotQuerySchema
} from '@/server/appointments';

export const dynamic = 'force-dynamic';

// With `serviceId` this is the SPEC-2-01 engine (services, resources, notice, horizon, buffers) and
// returns { startsAt, endsAt, resourceId } per slot. Without it, the original business-hours query.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const url = new URL(request.url);
      const ctx = { tenantId: svc.tenantId, role: 'system' as const };
      if (url.searchParams.has('serviceId')) {
        const input = parseSearchParams(url, slotQuerySchema);
        const slots = await withServiceTenant(svc, (tx) => listServiceSlots(ctx, input, { tx }));
        return NextResponse.json(
          {
            ok: true,
            slots: slots.map((s) => ({
              startsAt: s.startsAt.toISOString(),
              endsAt: s.endsAt.toISOString(),
              resourceId: s.resourceId
            }))
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
      const input = parseSearchParams(url, availabilityInputSchema);
      const slots = await withServiceTenant(svc, (tx) =>
        listAvailableSlots(ctx, input, { tx } as never)
      );
      return NextResponse.json(
        { ok: true, slots: slots.map((slot) => slot.toISOString()) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'appointments:read' }
);
