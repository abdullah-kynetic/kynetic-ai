import { NextResponse } from 'next/server';
import { getUsageCostReport } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { requireBillingAdminSession } from '../../billing/session';

export const dynamic = 'force-dynamic';

// SPEC-3-08. One client's month: units, our cost, and billed amount and margin where a rule is active.
export const GET = withApi(async (request) => {
  const admin = await requireBillingAdminSession(request);
  const q = new URL(request.url).searchParams;
  const data = await getUsageCostReport(admin, {
    tenantId: q.get('tenantId'),
    period: q.get('period')
  });
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
