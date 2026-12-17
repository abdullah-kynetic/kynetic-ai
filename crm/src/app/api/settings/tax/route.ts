import { NextResponse } from 'next/server';
import { moneyScope, noStore, readJson } from '@/server/money/api';
import { withApi } from '@/server/security/with-api';
import { getTaxSettings, updateTaxSettings } from '@/server/tax';

export const dynamic = 'force-dynamic';

// SPEC-3-10. Staff read; the owner saves, and the first save must acknowledge the tax note.
export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const data = await getTaxSettings(ctx);
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});

export const PUT = withApi(async (request) => {
  const { ctx } = await moneyScope(request, { write: true });
  const data = await updateTaxSettings(ctx, await readJson(request));
  return NextResponse.json({ ok: true, data }, { headers: noStore });
});
