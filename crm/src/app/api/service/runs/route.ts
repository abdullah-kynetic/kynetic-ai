import { errorResponse, ValidationError } from '@/server/errors';
import { openServiceRun } from '@/server/service-api';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth
} from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-S1-04. Opens a run for an n8n execution that did not start from a portal event. Client tokens
// with `runs:write` only. Idempotency-Key required.
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      if (!svc.tokenId) {
        return Response.json({ ok: false, error: { code: 'FORBIDDEN' } }, { status: 403 });
      }
      const raw = await request.text();
      if (raw.length > 4_000) throw new ValidationError({ '': ['too_big'] });
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new ValidationError({ '': ['invalid_json'] });
      }
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await openServiceRun(tx, svc, json);
        await auditService(tx, svc, {
          action: 'service.run_open',
          entity: 'run',
          entityId: data.runId,
          after: { route: 'POST /api/service/runs' }
        });
        return { status: data.created ? 201 : 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'runs:write' }
);
