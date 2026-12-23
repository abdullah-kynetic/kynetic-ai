import { errorResponse } from '@/server/errors';
import {
  listServiceReferralRequests,
  queueServiceReferralRequests,
  readJsonBody
} from '@/server/service-api';
import { idempotentResponse, runIdempotent } from '@/server/service-auth';
import { ModuleDisabledError, moduleDisabledResponse } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-RR-01. Referral requests. Reads and writes both use referral_requests:write.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const status = new URL(request.url).searchParams.get('status') ?? undefined;
      const data = await withServiceTenant(svc, async (tx) => {
        const result = await listServiceReferralRequests(tx, svc, status);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'referral_requests',
          after: { route: 'GET /api/service/referral-requests', returned: result.rows.length }
        });
        return result;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'referral_requests:write' }
);

// Queues requests for up to 25 named contacts. Requires an Idempotency-Key header.
export const POST = withServiceAuth(
  async (request, svc) => {
    try {
      const { raw, json } = await readJsonBody(request);
      const result = await runIdempotent(svc, request, raw, async (tx) => {
        const data = await queueServiceReferralRequests(tx, svc, json as Record<string, unknown>);
        await auditService(tx, svc, {
          action: 'service.referral_request_queue',
          entity: 'referral_request',
          after: { route: 'POST /api/service/referral-requests', contacts: data.length }
        });
        return { status: 201, body: { ok: true, data } };
      });
      return idempotentResponse(result);
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'referral_requests:write' }
);
