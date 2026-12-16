import { errorResponse } from '@/server/errors';
import { ModuleDisabledError, moduleDisabledResponse } from '@/server/modules';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth,
  withServiceTenant
} from '@/server/service-auth';
import { readJsonBody } from '@/server/service-api';
import { getBookingSettings, updateBookingSettings } from '@/server/appointments';

export const dynamic = 'force-dynamic';

const sys = (svc: { tenantId: string }) => ({ tenantId: svc.tenantId });

// Read only. Writes a `service.read` audit row.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const data = await withServiceTenant(svc, async (tx) => {
        const result = await getBookingSettings(tx);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'booking_settings',
          after: {
            route: 'GET /api/service/booking/settings',
            returned: Array.isArray(result) ? result.length : 1
          }
        });
        return result;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'appointments:read' }
);

// Requires an Idempotency-Key header.
export const PATCH = withServiceAuth(
  async (request, svc) => {
    try {
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await await updateBookingSettings(tx, sys(svc), json);
        await auditService(tx, svc, {
          action: 'service.booking_settings_update',
          entity: 'booking_settings',
          after: { route: 'PATCH /api/service/booking/settings' }
        });
        return { status: 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'appointments:write' }
);
