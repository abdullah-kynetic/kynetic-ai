import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, readJson, noStore } from '@/server/money/api';
import { getInvoice, updateInvoice, type InvoiceInput } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request);
  const invoice = await getInvoice(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, invoice }, { headers: noStore });
});

export const PATCH = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const invoice = await updateInvoice(
    ctx,
    idParam((await params).id),
    (await readJson(request)) as Partial<InvoiceInput>
  );
  return NextResponse.json({ ok: true, invoice }, { headers: noStore });
});
