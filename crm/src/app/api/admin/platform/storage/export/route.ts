import { NextResponse } from 'next/server';
import { exportStorageCsv } from '@/server/platform';
import { withApi } from '@/server/security/with-api';
import { requirePlatformStaff } from '../../access';

export const dynamic = 'force-dynamic';

// SPEC-7-08-A13. CSV of the storage report. Rate limited per staff user and audited.
export const GET = withApi(async (request) => {
  const ctx = await requirePlatformStaff(request);
  const csv = await exportStorageCsv(ctx);
  return new NextResponse(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="client-db-size-${new Date().toISOString().slice(0, 10)}.csv"`,
      'cache-control': 'private, no-store'
    }
  });
});
