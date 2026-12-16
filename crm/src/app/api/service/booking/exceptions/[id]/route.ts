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
import { deleteException } from '@/server/appointments';
import { parseInput, uuidSchema } from '@/server/validation';

export const dynamic = 'force-dynamic';

const sys = (svc: { tenantId: string }) => ({ tenantId: svc.tenantId });

// Requires an Idempotency-Key header.
export const DELETE = withServiceAuth(
  async (request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const id = parseInput(uuidSchema, (await context.params).id);
      const raw = '';
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await await deleteException(tx, sys(svc), id);
        await auditService(tx, svc, {
          action: 'service.booking_exception_remove',
          entity: 'availability_exception',
          after: { route: 'DELETE /api/service/booking/exceptions/{id}' }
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
