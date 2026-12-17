import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, readJson, noStore } from '@/server/money/api';
import { sendQuote } from '@/server/quotes';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const result = await sendQuote(
    ctx,
    idParam((await params).id),
    (await readJson(request)) as { channel: 'email' | 'sms' }
  );
  return NextResponse.json({ ok: true, result }, { headers: noStore });
});
