import { NextResponse } from 'next/server';
import { decideBillingAction } from '@/server/billing/kynetic-billing';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../../session';

export const dynamic = 'force-dynamic';

// SPEC-3-02. Body: { tenantId, decision: 'approve' | 'reject' }. Approving a suspension proposal is the
// only way a client is suspended for billing. Admin session only.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const admin = await requireBillingAdminSession(request);
  const { id } = await params;
  const { json } = await readJsonBody(request);
  const data = await decideBillingAction(admin, id, json);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
