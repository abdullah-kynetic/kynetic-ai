import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { AppError } from '@/server/errors';
import { noStore, limitPublic, PUBLIC_VIEW_RULE } from '@/server/money/api';
import { getPublicInvoice } from '@/server/invoices';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request, { params }: { params: Promise<{ token: string }> }) => {
  await limitPublic(request, PUBLIC_VIEW_RULE);
  const invoice = await getPublicInvoice((await params).token, {
    ip: clientIp(request)
  });
  if (!invoice) throw new AppError('NOT_FOUND');
  return NextResponse.json({ ok: true, invoice }, { headers: noStore });
});
