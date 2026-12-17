import { NextResponse } from 'next/server';
import { listCollectionCases } from '@/server/collections';
import { moneyScope, noStore } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-3-09. Overdue invoices and their reminders. Read only.
export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const status = new URL(request.url).searchParams.get('status') ?? undefined;
  const data = await listCollectionCases(ctx, { status });
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});
