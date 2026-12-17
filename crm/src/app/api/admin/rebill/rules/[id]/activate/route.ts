import { NextResponse } from 'next/server';
import { activateRebillRule } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../../../billing/session';

export const dynamic = 'force-dynamic';

// SPEC-3-08. Body: { tenantId, confirmText } where confirmText is the rule text typed back. Session only.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const admin = await requireBillingAdminSession(request);
  const { id } = await params;
  const { json } = await readJsonBody(request);
  const data = await activateRebillRule(admin, id, json);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
