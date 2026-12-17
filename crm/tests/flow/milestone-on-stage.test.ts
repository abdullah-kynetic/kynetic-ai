import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearSubscribers, deliver, type EventEnvelope } from '@/server/events';
import { getInvoice, issueInvoice, recordManualPayment } from '@/server/invoices';
import {
  activateSchedule,
  createSchedule,
  getSchedule,
  registerScheduleSubscribers
} from '@/server/invoices/schedules';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../helpers/fixtures';
import { newCustomer, NOON, setupMoney, type MoneyEnv } from '../helpers/money';

let env: MoneyEnv;
beforeAll(async () => {
  env = await setupMoney();
  clearSubscribers();
  registerScheduleSubscribers();
});
afterAll(async () => {
  clearSubscribers();
  await stopJobs();
  await env?.tdb.drop();
});

const messages = async () =>
  (
    await env.tdb.admin`select count(*)::int as n from messages where tenant_id = ${IDS.tenantA}`
  )[0]!.n as number;
const envelope = (dealId: string, toStageId: string): EventEnvelope => ({
  id: crypto.randomUUID(),
  name: 'deal.stage_changed',
  version: 1,
  tenantId: IDS.tenantA,
  occurredAt: NOON.toISOString(),
  actor: { type: 'user' },
  payload: { dealId, fromStageId: crypto.randomUUID(), toStageId }
});

describe('SPEC-3-06 flow: milestones on a stage change', () => {
  it('SPEC-3-06-A3 and A4: a stage change makes one draft, a repeat makes none, nothing is sent, and paying completes the schedule', async () => {
    const contactId = await newCustomer(env, { consent: 'email' });
    const [deal] = await env.tdb
      .admin`select id, pipeline_id from deals where tenant_id = ${IDS.tenantA} limit 1`;
    const [stage] = await env.tdb
      .admin`insert into pipeline_stages (tenant_id, pipeline_id, name, position) values (${IDS.tenantA}, ${deal!.pipeline_id}, 'Rough-in done', 60) returning id`;
    const s = await createSchedule(
      ctx.ownerA(),
      {
        contactId,
        dealId: deal!.id,
        totalMinor: 2_000_000,
        milestones: [
          {
            label: 'Rough-in complete',
            percent: 40,
            triggerKind: 'on_stage',
            triggerStageId: stage!.id
          },
          { label: 'Final payment', percent: 60, triggerKind: 'manual' }
        ]
      },
      { db: env.appDb }
    );
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    const before = await messages();

    const ev = envelope(deal!.id, stage!.id);
    expect(await deliver(ev, 'schedule-milestone-on-stage')).toBe('ran');
    expect(await deliver({ ...ev, id: crypto.randomUUID() }, 'schedule-milestone-on-stage')).toBe(
      'ran'
    );
    const after = await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(after.milestones.map((m) => m.status)).toEqual(['due', 'pending']);
    const drafts = await env.tdb
      .admin`select id, status, kind, total_minor from invoices where schedule_milestone_id = ${after.milestones[0]!.id}`;
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ status: 'draft', kind: 'milestone' });
    expect(Number(drafts[0]!.total_minor)).toBe(800_000);
    expect(await messages()).toBe(before); // nothing was sent to the customer
    const notices = await env.tdb
      .admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'Payment due: Rough-in complete'`;
    expect(notices[0]!.n).toBe(1);

    // The owner reviews and issues the draft, then the second milestone is marked due by hand.
    const first = await issueInvoice(ctx.ownerA(), drafts[0]!.id, { db: env.appDb, now: NOON });
    await recordManualPayment(
      ctx.ownerA(),
      first.invoice.id,
      { amountMinor: 800_000, method: 'check', idempotencyKey: 'ms-pay-1-abcd' },
      { db: env.appDb }
    );
    expect(
      (await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb })).schedule.status
    ).toBe('active');
    const { markMilestoneDue } = await import('@/server/invoices/schedules');
    const due = await markMilestoneDue(ctx.ownerA(), s.schedule.id, after.milestones[1]!.id, {
      db: env.appDb
    });
    const second = await issueInvoice(ctx.ownerA(), due.milestones[1]!.invoiceId!, {
      db: env.appDb,
      now: NOON
    });
    await recordManualPayment(
      ctx.ownerA(),
      second.invoice.id,
      { amountMinor: 1_200_000, method: 'cash', idempotencyKey: 'ms-pay-2-abcd' },
      { db: env.appDb }
    );
    const done = await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(done.milestones.map((m) => m.status)).toEqual(['paid', 'paid']);
    expect(done.schedule.status).toBe('completed');
    expect(
      (await getInvoice(ctx.ownerA(), first.invoice.id, { db: env.appDb })).invoice.status
    ).toBe('paid');
    expect(await messages()).toBe(before);
  });
});
