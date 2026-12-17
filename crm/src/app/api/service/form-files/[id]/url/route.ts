import { errorResponse } from '@/server/errors';
import { formFileUrlIn } from '@/server/forms';
import { ModuleDisabledError, moduleDisabledResponse, requireModule } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-5-06 section 5. A five-minute signed link to one file a visitor attached to a form. The key is
// never returned; a file that is not clean answers 409 CONFLICT.
export const GET = withServiceAuth(
  async (_request, svc, ctx: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await ctx.params;
      const data = await withServiceTenant(svc, async (tx) => {
        await requireModule({ tenantId: svc.tenantId, role: 'system' }, 'forms', { tx });
        const link = await formFileUrlIn(tx, svc.tenantId, id);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'form_file',
          entityId: id,
          after: { route: 'GET /api/service/form-files/{id}/url' }
        });
        return { id, ...link };
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'files:read' }
);
