import { NextResponse } from 'next/server';
import { getCollectionPolicy, updateCollectionPolicy } from '@/server/collections';
import { moneyScope, noStore, readJson } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';

export const dynamic = 'force-dynamic';

// SPEC-3-09. Owner only. The caps (5 days apart, 5 reminders) can be made stricter, never looser.
export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const data = await getCollectionPolicy(ctx);
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});

export const PATCH = withApi(async (request) => {
  const { ctx } = await moneyScope(request, { write: true });
  const data = await updateCollectionPolicy(ctx, await readJson(request));
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});
