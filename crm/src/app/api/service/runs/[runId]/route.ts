import { errorResponse } from '@/server/errors';
import { getServiceRun } from '@/server/service-api';
import { withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ runId: string }> };

// SPEC-4-10. One client-safe run with its steps (names, status, times; no payloads). 404 otherwise.
export const GET = withServiceAuth(
  async (_request, svc, context: Ctx) => {
    try {
      const { runId } = await context.params;
      const data = await withServiceTenant(svc, (tx) => getServiceRun(tx, runId));
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'runs:read' }
);
