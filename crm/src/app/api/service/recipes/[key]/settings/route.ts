import { errorResponse } from '@/server/errors';
import { ModuleDisabledError, moduleDisabledResponse } from '@/server/modules';
import { getRecipeSettings, putRecipeSettings, readJsonBody } from '@/server/service-api';
import {
  auditService,
  idempotentResponse,
  runIdempotent,
  withServiceAuth,
  withServiceTenant
} from '@/server/service-auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ key: string }> };

// SPEC-4-S1-03. n8n reads a client's settings for one recipe at the start of each run. Never cached.
export const GET = withServiceAuth(
  async (_request, svc, context: Ctx) => {
    try {
      const { key } = await context.params;
      const data = await withServiceTenant(svc, (tx) => getRecipeSettings(tx, svc, key));
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'settings:read' }
);

// Body: { ifMatchVersion, settings }. A stale version is a 409. Idempotency-Key required.
export const PUT = withServiceAuth(
  async (request, svc, context: Ctx) => {
    try {
      const { key } = await context.params;
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await putRecipeSettings(tx, svc, key, json);
        await auditService(tx, svc, {
          action: 'service.recipe_settings_put',
          entity: 'automation',
          after: {
            route: 'PUT /api/service/recipes/{key}/settings',
            key,
            version: data.settingsVersion
          }
        });
        return { status: 200, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'automation:write' }
);
