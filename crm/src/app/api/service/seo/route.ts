import { errorResponse } from '@/server/errors';
import { getServiceSeo } from '@/server/service-api';
import { ModuleDisabledError, moduleDisabledResponse } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-SEO: the client's SEO checklist, keywords, listing checks and monthly reports. Read only.
// Each read writes a `service.read` audit row.
export const GET = withServiceAuth(
  async (_request, svc) => {
    try {
      const data = await withServiceTenant(svc, async (tx) => {
        const result = await getServiceSeo(tx, svc);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'seo',
          after: { route: 'GET /api/service/seo', checklist: result.checklist.length }
        });
        return result;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'reputation:read' }
);
