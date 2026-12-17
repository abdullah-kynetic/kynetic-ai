import { bookingReport, parseBookingQuery } from '@/server/booking-analytics';
import { errorResponse } from '@/server/errors';
import { auditService, withServiceAuth, withServiceTenant } from '@/server/service-auth';

export const dynamic = 'force-dynamic';

// SPEC-2-09: booking numbers for a range of local dates (tenant timezone, both ends included, at
// most 366 days), grouped by source, week, service or resource. Aggregates only. Each read writes a
// `service.read` audit row.
export const GET = withServiceAuth(
  async (request, svc) => {
    try {
      const query = parseBookingQuery(new URL(request.url).searchParams);
      const data = await withServiceTenant(svc, async (tx) => {
        const report = await bookingReport(tx, query);
        await auditService(tx, svc, {
          action: 'service.read',
          entity: 'report',
          after: { route: 'GET /api/service/reports/booking', groupBy: query.groupBy }
        });
        return report;
      });
      return Response.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      return errorResponse(error);
    }
  },
  { requiredScope: 'reports:read' }
);
