import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { idParam, moneyScope, noStore } from '@/server/money/api';
import { activateSchedule } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const POST = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, {
    write: true,
    action: 'tenant_data.write'
  });
  const schedule = await activateSchedule(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, schedule }, { headers: noStore });
});
