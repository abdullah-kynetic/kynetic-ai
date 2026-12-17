import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { AppError } from '@/server/errors';
import { checkInvoiceReturn } from '@/server/invoices';
import { limitPublic, noStore, PUBLIC_VIEW_RULE } from '@/server/money/api';

export const dynamic = 'force-dynamic';

// SPEC-3-05-A3: read-only. The return from the processor never changes state; only a verified event does.
export const GET = withApi(async (request, { params }: { params: Promise<{ token: string }> }) => {
  await limitPublic(request, PUBLIC_VIEW_RULE);
  const status = await checkInvoiceReturn((await params).token);
  if (!status) throw new AppError('NOT_FOUND');
  return NextResponse.json({ ok: true, status }, { headers: noStore });
});
