import { errorResponse } from '@/server/errors';
import { readJsonBody, replayServiceMoneyWebhook } from '@/server/service-api';
import { withPlatformAuth } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-3-01 section 6. Body: { reason, force? }. Replays a dead, failed or unrouted money webhook once,
// with an audit row. A processed one needs force=true, which is safe because every ledger post is keyed.
export const POST = withPlatformAuth(
  async (request, plat, context: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await context.params;
      const { json } = await readJsonBody(request);
      const data = await replayServiceMoneyWebhook(plat, id, json);
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'settings:write' }
);
