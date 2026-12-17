import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { AppError } from '@/server/errors';
import { noStore, limitPublic, PUBLIC_VIEW_RULE } from '@/server/money/api';
import { getPublicQuote } from '@/server/quotes';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request, { params }: { params: Promise<{ token: string }> }) => {
  await limitPublic(request, PUBLIC_VIEW_RULE);
  const quote = await getPublicQuote((await params).token, {
    ip: clientIp(request)
  });
  if (!quote) throw new AppError('NOT_FOUND');
  return NextResponse.json({ ok: true, quote }, { headers: noStore });
});
