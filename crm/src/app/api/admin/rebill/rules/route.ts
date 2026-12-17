import { NextResponse } from 'next/server';
import { createRebillRule, listRebillRules } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../billing/session';

export const dynamic = 'force-dynamic';
const noStore = { 'Cache-Control': 'no-store' };

// SPEC-3-08. Usage rules for one client. Admin session only; a new rule is always inactive.
export const GET = withApi(async (request) => {
  const admin = await requireBillingAdminSession(request);
  const tenantId = new URL(request.url).searchParams.get('tenantId');
  const data = await listRebillRules(admin, { tenantId });
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});

export const POST = withApi(async (request) => {
  const admin = await requireBillingAdminSession(request);
  const { json } = await readJsonBody(request);
  const data = await createRebillRule(admin, json);
  return NextResponse.json({ ok: true, data }, { status: 201, headers: noStore });
});
