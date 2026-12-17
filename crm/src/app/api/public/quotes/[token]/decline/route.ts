import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { readJson, noStore, limitPublic, PUBLIC_ACCEPT_RULE } from '@/server/money/api';
import { declinePublicQuote } from '@/server/quotes';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ token: string }> }) => {
  await limitPublic(request, PUBLIC_ACCEPT_RULE);
  const result = await declinePublicQuote(
    (await params).token,
    (await readJson(request)) as { reason?: string }
  );
  return NextResponse.json({ ok: true, result }, { headers: noStore });
});
