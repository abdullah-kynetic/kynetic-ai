import { NextResponse } from 'next/server';
import { withApi } from '@/server/security/with-api';
import { AppError } from '@/server/errors';
import { idParam, moneyScope, readJson, noStore } from '@/server/money/api';
import { getSchedule, updateDraftSchedule, type ScheduleInput } from '@/server/invoices';

export const dynamic = 'force-dynamic';

export const GET = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request);
  const schedule = await getSchedule(ctx, idParam((await params).id));
  return NextResponse.json({ ok: true, schedule }, { headers: noStore });
});

// Draft schedules only; the service refuses an active one.
export const PATCH = withApi(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { ctx } = await moneyScope(request, { write: true });
  const body = (await readJson(request)) as {
    milestones?: ScheduleInput['milestones'];
  };
  if (!body.milestones) throw new AppError('VALIDATION_FAILED');
  const schedule = await updateDraftSchedule(ctx, idParam((await params).id), body.milestones);
  return NextResponse.json({ ok: true, schedule }, { headers: noStore });
});
