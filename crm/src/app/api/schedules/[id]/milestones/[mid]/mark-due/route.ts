import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, noStore } from '@/server/money/api';
import { markMilestoneDue } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const POST = withApi(
  async (request, { params }: { params: Promise<{ id: string; mid: string }> }) => {
    const { ctx } = await moneyScope(request, { write: true });
    const p = await params;
    const result = await markMilestoneDue(ctx, idParam(p.id), idParam(p.mid));
    return NextResponse.json({ ok: true, result }, { headers: noStore });
  }
);
