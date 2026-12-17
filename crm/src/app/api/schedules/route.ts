import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { moneyScope, readJson, noStore } from '@/server/money/api';
import { createSchedule, listSchedules, type ScheduleInput } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request) => {
  const { ctx } = await moneyScope(request);
  const schedules = await listSchedules(ctx);
  return NextResponse.json({ ok: true, schedules }, { headers: noStore });
});

export const POST = withApi(async (request) => {
  const { ctx } = await moneyScope(request, { write: true });
  const schedule = await createSchedule(ctx, (await readJson(request)) as ScheduleInput);
  return NextResponse.json({ ok: true, schedule }, { status: 201, headers: noStore });
});
