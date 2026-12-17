import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, noStore } from '@/server/money/api';
import { voidQuote } from '@/server/quotes';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const quote = await voidQuote(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, quote }, { headers: noStore });
});
