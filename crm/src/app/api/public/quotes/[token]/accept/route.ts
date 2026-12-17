import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { readJson, noStore, limitPublic, PUBLIC_ACCEPT_RULE } from '@/server/money/api';
import { acceptPublicQuote } from '@/server/quotes';
import { clientIp } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ token: string }> }) => {
  await limitPublic(request, PUBLIC_ACCEPT_RULE);
  const result = await acceptPublicQuote((await params).token, (await readJson(request)) as never, {
    ip: clientIp(request),
    userAgent: request.headers.get('user-agent') ?? ''
  });
  return NextResponse.json({ ok: true, result }, { headers: noStore });
});
