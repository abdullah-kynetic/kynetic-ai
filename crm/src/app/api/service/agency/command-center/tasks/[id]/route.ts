import { adminKeyActor } from '@/server/command-center/admin-key';
import { fromFlatUpdate } from '@/server/command-center/flat';
import { updateTask } from '@/server/command-center/service';
import { errorResponse } from '@/server/errors';
import { readJsonBody } from '@/server/service-api';
import { idempotentResponse, runIdempotent, withServiceAuth } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// Partial update of one task. Send `status: "done"` to complete it. Idempotency-Key required.
export const PATCH = withServiceAuth(
  async (request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await context.params;
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const actor = await adminKeyActor(tx, svc);
        const data = await updateTask(tx, svc.tenantId, actor, id, fromFlatUpdate(json));
        return { status: 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tasks:write' }
);
