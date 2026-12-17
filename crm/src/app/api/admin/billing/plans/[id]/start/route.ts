import { NextResponse } from 'next/server';
import { startBilling } from '@/server/billing/kynetic-billing';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../../session';

export const dynamic = 'force-dynamic';

// SPEC-3-02. Body: { tenantId, confirmAmounts: { setupMinor, monthlyMinor } }. Admin session only; the
// confirmed amounts must equal the plan. Stripe test mode only; re-running resumes a partial start.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const admin = await requireBillingAdminSession(request);
  const { id } = await params;
  const { json } = await readJsonBody(request);
  const data = await startBilling(admin, id, json);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
