import { errorResponse } from '@/server/errors';
import { listFormSubmissions, listSubmissionsSchema } from '@/server/forms';
import { ModuleDisabledError, moduleDisabledResponse, requireModule } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';
import { parseInput } from '@/server/validation';

export const dynamic = 'force-dynamic';

// SPEC-5-03 section 5. Submissions of this business's forms, newest first. Filters: formId, status,
// from, to, before (paging), limit. Each read writes a `service.read` audit row.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const params = Object.fromEntries(new URL(request.url).searchParams);
      const filters = parseInput(listSubmissionsSchema, params);
      const data = await withServiceTenant(svc, async (tx) => {
        await requireModule({ tenantId: svc.tenantId, role: 'system' }, 'forms', { tx });
        const rows = await listFormSubmissions(tx, filters);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'form_submissions',
          after: {
            route: 'GET /api/service/form-submissions',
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
  { requiredScope: 'forms:read' }
);
