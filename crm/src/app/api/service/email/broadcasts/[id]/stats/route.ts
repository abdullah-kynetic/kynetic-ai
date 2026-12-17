import { AppError, errorResponse } from '@/server/errors';
import { broadcastStatsIn } from '@/server/email';
import { ModuleDisabledError, moduleDisabledResponse, requireModule } from '@/server/modules';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-6-02 section 5. Read only: one broadcast's status, dates and counts (sent, delivered, bounced,
// complained, skipped by reason). No recipient addresses.
export const GET = withServiceAuth(
  async (_request, svc, context: { params: Promise<{ id: string }> }) => {
    try {
      const { id } = await context.params;
      const data = await withServiceTenant(svc, async (tx) => {
        await requireModule({ tenantId: svc.tenantId, role: 'system' }, 'email_marketing', { tx });
        const stats = await broadcastStatsIn(tx, id);
        if (!stats) throw new AppError('NOT_FOUND');
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'email_broadcasts',
          entityId: id,
          after: { route: 'GET /api/service/email/broadcasts/{id}/stats' }
        });
        return stats;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      if (error instanceof ModuleDisabledError) return moduleDisabledResponse(error);
      return errorResponse(error);
    }
  },
  { requiredScope: 'email:broadcasts:read' }
);
