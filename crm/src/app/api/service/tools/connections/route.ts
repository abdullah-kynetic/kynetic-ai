import { errorResponse } from '@/server/errors';
import { listConnections, listToolCatalog } from '@/server/tool-connections';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-10. The client's connected apps and the reviewed tools with their on/off state. No keys.
export const GET = withServiceAuth(
  async (_request, svc) => {
    try {
      const ctx = { tenantId: svc.tenantId, role: 'system' as const };
      const data = await withServiceTenant(svc, async (tx) => ({
        connections: await listConnections(ctx, { tx }),
        catalog: await listToolCatalog(ctx, { tx })
      }));
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'tools:read' }
);
