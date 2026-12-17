import { listEvalReports } from '@/server/agents';
import { errorResponse } from '@/server/errors';
import { platformContext, withPlatformAuth } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-4-09 / 4-10. Agent recipe eval reports across every recipe. Query: recipe, limit. No client data.
export const GET = withPlatformAuth(
  async (request, plat) => {
    try {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const data = await listEvalReports(platformContext(plat), params);
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'agents:read' }
);
