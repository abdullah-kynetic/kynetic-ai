import { errorResponse } from '@/server/errors';
import { listTemplatesIn, templateListSchema } from '@/server/email';
import { ModuleDisabledError, moduleDisabledResponse, requireModule } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';
import { parseInput } from '@/server/validation';

export const dynamic = 'force-dynamic';

// SPEC-6-05 section 5. Read only: this business's saved email templates (not archived), by name.
// Saving, archiving or sending a template is not exposed to service tokens in v1.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const filters = parseInput(templateListSchema, params);
      const data = await withServiceTenant(svc, async (tx) => {
        await requireModule({ tenantId: svc.tenantId, role: 'system' }, 'email_marketing', { tx });
        const rows = await listTemplatesIn(tx, filters);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'email_templates',
          after: {
            route: 'GET /api/service/email/templates',
            count: rows.length
          }
        });
        return rows;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'email:templates:read' }
);
