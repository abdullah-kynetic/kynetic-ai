import { adminKeyActor } from '@/server/command-center/admin-key';
import { fromFlatCreate } from '@/server/command-center/flat';
import { createTask, listCompleted, listTasks } from '@/server/command-center/service';
import { errorResponse } from '@/server/errors';
import { readJsonBody } from '@/server/service-api';
import { idempotentResponse, runIdempotent } from '@/server/service-auth';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// The Command Center task lists, admin key only. `?status=done` returns the newest completions.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const done = new URL(request.url).searchParams.get('status') === 'done';
      const data = await withServiceTenant(svc, async (tx) => {
        await adminKeyActor(tx, svc);
        return done ? { done: await listCompleted(tx) } : listTasks(tx);
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tasks:read' }
);

// Idempotency-Key required. Adds one task to the owner's own list. Nothing is sent to anyone.
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const actor = await adminKeyActor(tx, svc);
        const data = await createTask(tx, svc.tenantId, actor, fromFlatCreate(json));
        return { status: 201, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tasks:write' }
);
