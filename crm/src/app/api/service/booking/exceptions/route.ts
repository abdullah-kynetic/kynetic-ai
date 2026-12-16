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
import { createException, listExceptions } from '@/server/appointments';

export const dynamic = 'force-dynamic';

const sys = (svc: { tenantId: string }) => ({ tenantId: svc.tenantId });

// Read only. Writes a `service.read` audit row.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const query = Object.fromEntries(new URL(request.url).searchParams);
      const data = await withServiceTenant(svc, async (tx) => {
        const result = await listExceptions(tx, query);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'availability_exception',
          after: {
            route: 'GET /api/service/booking/exceptions',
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
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await await createException(tx, sys(svc), json);
        await auditService(tx, svc, {
          action: 'service.booking_exception_add',
          entity: 'availability_exception',
          after: { route: 'POST /api/service/booking/exceptions' }
        });
        return { status: 201, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'appointments:write' }
);
