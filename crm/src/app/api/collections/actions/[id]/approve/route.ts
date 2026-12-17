import { NextResponse } from 'next/server';
import { approveCollectionAction, sendCollectionAction } from '@/server/collections';
import { idParam, moneyScope, noStore, readJson } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-3-09. Owner only, signed in. Body: { body? } (edited text). Approving twice sends once; the send
// re-checks the invoice and passes the outbound gate now, not when the reminder was drafted.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const id = idParam((await params).id);
  const approved = await approveCollectionAction(ctx, id, await readJson(request));
  const send = approved.toSend ? await sendCollectionAction(ctx.tenantId, id) : null;
  return NextResponse.json({ ok: true, data: { ...approved, send } }, { headers: noStore });
});
