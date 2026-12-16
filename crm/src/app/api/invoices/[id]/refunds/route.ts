import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, readJson, noStore } from '@/server/money/api';
import { requestRefund } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, {
    write: true,
    action: 'payments.refund'
  });
  const result = await requestRefund(
    ctx,
    idParam((await params).id),
    (await readJson(request)) as never
  );
  return NextResponse.json({ ok: true, result }, { headers: noStore });
});
