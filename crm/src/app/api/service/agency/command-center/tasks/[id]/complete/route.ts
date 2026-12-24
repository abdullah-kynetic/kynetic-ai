import { adminKeyActor } from '@/server/command-center/admin-key';
import { completeTask } from '@/server/command-center/service';
import { errorResponse } from '@/server/errors';
import { idempotentResponse, runIdempotent, withServiceAuth } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// Marks one task done. A repeat on a done task changes nothing. Idempotency-Key required, no body.
export const POST = withServiceAuth(
  async (request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await context.params;
      const result = await runIdempotent(svc, request, '', async (tx) => {
        const actor = await adminKeyActor(tx, svc);
        const data = await completeTask(tx, svc.tenantId, actor, id);
        return { status: 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tasks:write' }
);
