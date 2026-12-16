import { NextResponse } from 'next/server';
import { listApprovals } from '@/server/approvals';
import { can } from '@/server/auth/permissions';
import { AppError } from '@/server/errors';
import { requestScope } from '@/server/shell';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-4-08: the pending-approvals inbox for the signed-in person's own client.
export const GET = withApi(async (request) => {
  const { ctx, actor } = await requestScope(request.headers);
  if (!can(actor, 'tenant_data.read', ctx.tenantId)) throw new AppError('FORBIDDEN');
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  return NextResponse.json({ ok: true, data: await listApprovals(ctx, { status }) });
});
