import { NextResponse } from 'next/server';
import { decideApproval } from '@/server/approvals';
import { AppError } from '@/server/errors';
import { requestScope } from '@/server/shell';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-4-08. Only a signed-in person decides. A second decision is a 409.
export const POST = withApi(async (request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new AppError('NOT_FOUND');
  const { ctx, actor } = await requestScope(request.headers);
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    json = null;
  }
  const row = await decideApproval(ctx, actor, id, json);
  return NextResponse.json({ ok: true, data: { id: row.id, status: row.status } });
});
