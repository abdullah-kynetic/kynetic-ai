import { NextResponse } from 'next/server';
import { approveRebillRun } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../../../billing/session';

export const dynamic = 'force-dynamic';

// SPEC-3-08. Body: { tenantId, confirmTotalMinor, acknowledgeUnknown? }. Session only; the typed total must equal the run total.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const admin = await requireBillingAdminSession(request);
  const { id } = await params;
  const { json } = await readJsonBody(request);
  const data = await approveRebillRun(admin, id, json);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
