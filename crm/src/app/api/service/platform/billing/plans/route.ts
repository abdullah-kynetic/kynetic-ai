import { errorResponse } from '@/server/errors';
import { createServiceBillingPlanDraft, readJsonBody } from '@/server/service-api';
import { withPlatformAuth } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-3-02. Drafts a Kynetic billing plan with typed amounts. A draft only: nothing reaches Stripe, and
// no service route can start billing, change an amount or suspend (those need an admin in the portal).
export const POST = withPlatformAuth(
  async (request, plat) => {
    try {
      const { json } = await readJsonBody(request);
      const data = await createServiceBillingPlanDraft(plat, json);
      return Response.json(
        { ok: true, data },
        { status: data.created ? 201 : 200, headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'settings:write' }
);
