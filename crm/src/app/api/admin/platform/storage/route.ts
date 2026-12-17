import { NextResponse } from 'next/server';
import { storageReport } from '@/server/platform';
import { withApi } from '@/server/security/with-api';
import { requirePlatformStaff } from '../access';

export const dynamic = 'force-dynamic';

// SPEC-7-08. The DB size per client report: each client's latest snapshot on or before asOf.
export const GET = withApi(async (request) => {
  const ctx = await requirePlatformStaff(request);
  const asOf = new URL(request.url).searchParams.get('asOf') ?? undefined;
  const data = await storageReport(ctx, asOf);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
