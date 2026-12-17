import { NextResponse } from 'next/server';
import { costCsv, costReportForApi } from '@/server/platform';
import { withApi } from '@/server/security/with-api';
import { requirePlatformStaff } from '../access';

export const dynamic = 'force-dynamic';

// SPEC-7-10 section 5. The per-client cost table for one month: staff only, rate limited per staff user,
// and audited on every read (A13). Read only. `format=csv` returns the same table as a download.
export const GET = withApi(async (request) => {
  const ctx = await requirePlatformStaff(request);
  const params = new URL(request.url).searchParams;
  const data = await costReportForApi(ctx, params.get('month') ?? undefined);
  if (params.get('format') === 'csv')
    return new NextResponse(costCsv(data.rows), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="client-cost-${data.month}.csv"`,
        'Cache-Control': 'no-store'
      }
    });
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
