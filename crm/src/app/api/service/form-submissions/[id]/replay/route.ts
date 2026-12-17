import { errorResponse } from '@/server/errors';
import { replayFormSubmission } from '@/server/forms';
import { ModuleDisabledError, moduleDisabledResponse, requireModule } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-5-03 section 5. Queues a failed submission again. A processed one answers 409 CONFLICT, so a
// second replay never makes a second lead.
export const POST = withServiceAuth(
  async (_request, svc, ctx: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await ctx.params;
      const data = await withServiceTenant(svc, async (tx) => {
        await requireModule({ tenantId: svc.tenantId, role: 'system' }, 'forms', { tx });
        const result = await replayFormSubmission(tx, id);
        await auditService(tx, svc, {
          action: 'service.form_submission_replay',
          entity: 'form_submission',
          entityId: id,
          after: { route: 'POST /api/service/form-submissions/:id/replay' }
        });
        return result;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'forms:write' }
);
