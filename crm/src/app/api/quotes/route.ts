import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { moneyScope, readJson, noStore } from '@/server/money/api';
import { createQuote, listQuotes, type QuoteInput, type QuoteStatus } from '@/server/quotes';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const url = new URL(request.url);
  const status = url.searchParams.get('status') ?? undefined;
  const limit = Number(url.searchParams.get('limit') ?? 50);
  const quotes = await listQuotes(ctx, {
    status: status as QuoteStatus | undefined,
    limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 50
  });
  return NextResponse.json({ ok: true, quotes }, { headers: noStore });
});

export const POST = withApi(async (request) => {
  const { ctx } = await moneyScope(request, { write: true });
  const quote = await createQuote(ctx, (await readJson(request)) as QuoteInput);
  return NextResponse.json({ ok: true, quote }, { status: 201, headers: noStore });
});
