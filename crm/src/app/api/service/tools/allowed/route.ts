import { errorResponse, ValidationError } from '@/server/errors';
import { readJsonBody } from '@/server/service-api';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth
} from '@/server/service-auth';
import { setToolEnabled } from '@/server/tool-connections';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({ toolSlug: z.string().trim().min(1).max(120), enabled: z.boolean() })
  .strict();

// SPEC-4-10. Turns one reviewed tool on or off for this client. A connection may turn read tools on and
// any tool off. Turning a write tool on stays with the owner in the portal (403), and a send tool can
// never be turned on (403). Idempotency-Key required.
export const PUT = withServiceAuth(
  async (request, svc) => {
    try {
      const { raw, json } = await readJsonBody(request);
      const parsed = bodySchema.safeParse(json);
      if (!parsed.success) throw new ValidationError({ '': ['invalid'] });
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        // `staff` passes the manager check but never the owner-only write-tool confirmation.
        await setToolEnabled({ tenantId: svc.tenantId, role: 'staff' }, parsed.data, { tx });
        await auditService(tx, svc, {
          action: 'service.tool_allowed_put',
          entity: 'client_allowed_tool',
          after: {
            route: 'PUT /api/service/tools/allowed',
            toolSlug: parsed.data.toolSlug,
            enabled: parsed.data.enabled
          }
        });
        return { status: 200, body: { ok: true, data: parsed.data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tools:write' }
);
