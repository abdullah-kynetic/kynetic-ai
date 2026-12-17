import { listAgentRuns } from '@/server/agents';
import { errorResponse } from '@/server/errors';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-10. The client's agent runs, newest first. Query: status, recipe, before, limit.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const data = await withServiceTenant(svc, (tx) => listAgentRuns(tx, params));
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'agents:read' }
);
