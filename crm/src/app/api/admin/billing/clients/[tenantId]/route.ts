import { NextResponse } from 'next/server';
import { getClientBillingState } from '@/server/billing/kynetic-billing';
import { withApi } from '@/server/security/with-api';
import { requireBillingAdminSession } from '../../session';

export const dynamic = 'force-dynamic';

// SPEC-3-02. One client's Kynetic billing state. Admin session only.
export const GET = withApi(
  async (request, { params }: { params: Promise<{ tenantId: string }> }) => {
    const admin = await requireBillingAdminSession(request);
    const { tenantId } = await params;
    const data = await getClientBillingState(admin, tenantId);
    return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
  }
);
