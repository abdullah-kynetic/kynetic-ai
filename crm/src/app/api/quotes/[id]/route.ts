import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, readJson, noStore } from '@/server/money/api';
import { getQuote, updateQuote, type QuoteInput } from '@/server/quotes';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request);
  const quote = await getQuote(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, quote }, { headers: noStore });
});

export const PATCH = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const quote = await updateQuote(
    ctx,
    idParam((await params).id),
    (await readJson(request)) as Partial<QuoteInput>
  );
  return NextResponse.json({ ok: true, quote }, { headers: noStore });
});
