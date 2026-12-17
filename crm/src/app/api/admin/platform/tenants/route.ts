import { NextResponse } from 'next/server';
import { AppError } from '@/server/errors';
import { listPlatformTenants, platformFiltersSchema } from '@/server/platform';
import { withApi } from '@/server/security/with-api';
import { requirePlatformStaff } from '../access';

export const dynamic = 'force-dynamic';

// SPEC-7-08. Health card per client. Counts, dates and ids only; no contact data.
export const GET = withApi(async (request) => {
  const ctx = await requirePlatformStaff(request);
  const q = Object.fromEntries(new URL(request.url).searchParams);
  const filters = platformFiltersSchema.safeParse(q);
  if (!filters.success) throw new AppError('VALIDATION_FAILED');
  const data = await listPlatformTenants(ctx, filters.data);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
