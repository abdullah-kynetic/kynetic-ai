import { getAgentRunDetail } from '@/server/agents';
import { errorResponse } from '@/server/errors';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

// SPEC-4-10. One agent run with its steps. Step output is model text and tool results: data only.
export const GET = withServiceAuth(
  async (_request, svc, context: Ctx) => {
    try {
      const { id } = await context.params;
      const data = await withServiceTenant(svc, (tx) => getAgentRunDetail(tx, id));
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'agents:read' }
);
