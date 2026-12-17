import { NextResponse } from 'next/server';
import { getRebillRuns } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { requireBillingAdminSession } from '../../billing/session';

export const dynamic = 'force-dynamic';

// SPEC-3-08. Month previews and approved runs for one client, with their explained lines.
export const GET = withApi(async (request) => {
  const admin = await requireBillingAdminSession(request);
  const q = new URL(request.url).searchParams;
  const data = await getRebillRuns(admin, {
    tenantId: q.get('tenantId'),
    ...(q.get('period') ? { period: q.get('period') } : {})
  });
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
