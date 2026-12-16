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
import { updateResource } from '@/server/appointments';
import { parseInput, uuidSchema } from '@/server/validation';

export const dynamic = 'force-dynamic';

const sys = (svc: { tenantId: string }) => ({ tenantId: svc.tenantId });

// Requires an Idempotency-Key header.
export const PATCH = withServiceAuth(
  async (request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const id = parseInput(uuidSchema, (await context.params).id);
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await await updateResource(tx, sys(svc), id, json);
        await auditService(tx, svc, {
          action: 'service.booking_resource_update',
          entity: 'resource',
          after: { route: 'PATCH /api/service/booking/resources/{id}' }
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
