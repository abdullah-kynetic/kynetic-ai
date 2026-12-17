import { NextResponse } from 'next/server';
import { createBillingPlanDraft } from '@/server/billing/kynetic-billing';
import { withApi } from '@/server/security/with-api';
import { readJsonBody } from '@/server/service-api';
import { requireBillingAdminSession } from '../session';

export const dynamic = 'force-dynamic';

// SPEC-3-02. Admin creates a draft billing plan with typed amounts. Nothing reaches Stripe here.
export const POST = withApi(async (request) => {
  const admin = await requireBillingAdminSession(request);
  const { json } = await readJsonBody(request);
  const result = await createBillingPlanDraft(admin, json);
  return NextResponse.json(
    { ok: true, plan: result.plan },
    { status: result.created ? 201 : 200, headers: { 'Cache-Control': 'no-store' } }
  );
});
