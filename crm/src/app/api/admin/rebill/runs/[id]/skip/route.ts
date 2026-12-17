import { NextResponse } from 'next/server';
import { skipRebillRun } from '@/server/billing/rebill';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../../../../billing/session';

export const dynamic = 'force-dynamic';

// SPEC-3-08. Body: { tenantId }. Skips a preview month; nothing is billed for it.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const admin = await requireBillingAdminSession(request);
  const { id } = await params;
  const { json } = await readJsonBody(request);
  const data = await skipRebillRun(admin, id, json);
  return NextResponse.json({ ok: true, data }, { headers: { 'Cache-Control': 'no-store' } });
});
