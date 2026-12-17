import { NextResponse } from 'next/server';
import { skipCollectionAction } from '@/server/collections';
import { idParam, moneyScope, noStore } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-3-09. Owner only. Skips a waiting reminder; the next one is drafted on its own date.
export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const data = await skipCollectionAction(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});
