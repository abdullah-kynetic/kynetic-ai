import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { moneyScope, readJson, noStore } from '@/server/money/api';
import { createInvoice, listInvoices, type InvoiceInput } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const url = new URL(request.url);
  const limit = Number(url.searchParams.get('limit') ?? 50);
  const invoices = await listInvoices(ctx, {
    status: url.searchParams.get('status') ?? undefined,
    limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 100) : 50
  });
  return NextResponse.json({ ok: true, invoices }, { headers: noStore });
});

export const POST = withApi(async (request) => {
  const { ctx } = await moneyScope(request, { write: true });
  const invoice = await createInvoice(ctx, (await readJson(request)) as InvoiceInput);
  return NextResponse.json({ ok: true, invoice }, { status: 201, headers: noStore });
});
