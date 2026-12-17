import { AgentRefusedError, startAgentRun } from '@/server/agents';
import { errorResponse, ValidationError } from '@/server/errors';
import { readJsonBody } from '@/server/service-api';
import {
  auditService,
  idempotencyKeyFrom,
  withServiceAuth,
  withServiceTenant
} from '@/server/service-auth';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ recipe: string }> };

const bodySchema = z.object({ inputs: z.record(z.string(), z.unknown()) }).strict();

// SPEC-4-07 / 4-10. Starts an approved agent recipe for this client. Body: { inputs }. The agent never
// sends: money steps and first messages stop at a person's approval in the portal. A refusal (agents
// off, module off, recipe not approved) is data in a 409 with the reason. Idempotency-Key required: a
// repeat returns the run the first call started.
export const POST = withServiceAuth(
  async (request, svc, context: Ctx) => {
    try {
      const { recipe } = await context.params;
      const key = idempotencyKeyFrom(request);
      const { json } = await readJsonBody(request);
      const parsed = bodySchema.safeParse(json);
      if (!parsed.success) throw new ValidationError({ inputs: ['invalid'] });
      const run = await startAgentRun(
        { tenantId: svc.tenantId, role: 'system' },
        { recipeKey: recipe, inputs: parsed.data.inputs, idempotencyKey: `svc:${key}` }
      );
      await withServiceTenant(svc, (tx) =>
        auditService(tx, svc, {
          action: 'service.agent_run_start',
          entity: 'agent_run',
          entityId: run.id,
          after: { route: 'POST /api/service/agents/{recipe}/runs', recipe }
        })
      );
      return Response.json(
        { ok: true, data: { agentRunId: run.id, status: run.status } },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      if (error instanceof AgentRefusedError) {
        return Response.json(
          { ok: false, error: { code: 'agent_refused', reason: error.code } },
          { status: 409, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return errorResponse(error);
    }
  },
  { requiredScope: 'agents:run' }
);
