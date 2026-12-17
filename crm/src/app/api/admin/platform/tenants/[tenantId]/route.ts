import { NextResponse } from 'next/server';
import { getPlatformTenant } from '@/server/platform';
import { withApi } from '@/server/security/with-api';
import { requirePlatformStaff } from '../../access';

export const dynamic = 'force-dynamic';

// SPEC-7-08. One client's health card plus its custom domain list.
export const GET = withApi(
  async (request, { params }: { params: Promise<{ tenantId: string }> }) => {
    const ctx = await requirePlatformStaff(request);
    const { tenantId } = await params;
    const data = await getPlatformTenant(ctx, tenantId);
    return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  }
);
