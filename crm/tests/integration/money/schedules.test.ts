import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getInvoice, issueInvoice, recordManualPayment } from '@/server/invoices';
import {
  activateSchedule,
  cancelSchedule,
  createSchedule,
  getSchedule,
  markMilestoneDue,
  onDealStageChangedTx,
  runDateTriggers,
  updateDraftSchedule,
  updateMilestone
} from '@/server/invoices/schedules';
import { stopJobs } from '@/server/jobs';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS } from '../../helpers/fixtures';
import { newCustomer, NOON, setupMoney, type MoneyEnv } from '../../helpers/money';

let env: MoneyEnv;
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

async function stage(name: string) {
  const [p] = await env.tdb
    .admin`select id from pipelines where tenant_id = ${IDS.tenantA} limit 1`;
  const [s] = await env.tdb
    .admin`insert into pipeline_stages (tenant_id, pipeline_id, name, position) values (${IDS.tenantA}, ${p!.id}, ${name}, 50) returning id`;
  return s!.id as string;
}

/** A schedule on a job worth $10,000: deposit 30 percent on accept, 70 percent when the stage is reached. */
async function schedule(
  over: { stageId?: string | null; kind?: 'on_stage' | 'on_date' | 'manual'; dueOn?: string } = {}
) {
  const contactId = await newCustomer(env, { consent: 'email' });
  const s = await createSchedule(
    ctx.ownerA(),
    {
      contactId,
      totalMinor: 1_000_000,
      milestones: [
        { label: 'Deposit', percent: 30, triggerKind: 'manual' },
        {
          label: 'Materials delivered',
          percent: 70,
          triggerKind: over.kind ?? 'manual',
          triggerStageId: over.stageId ?? null,
          dueOn: over.dueOn
        }
      ]
    },
    { db: env.appDb }
  );
  return s;
}

describe('SPEC-3-06 schedules', () => {
  it('stores the split as whole cents and the remainder goes to the last milestone', async () => {
    const s = await schedule();
    expect(s.milestones.map((m) => m.amountMinor)).toEqual([300_000, 700_000]);
    expect(s.sumMatches).toBe(true);
    const odd = await createSchedule(
      ctx.ownerA(),
      {
        totalMinor: 100001,
        milestones: [
          { label: 'a', percent: 33.33, triggerKind: 'manual' },
          { label: 'b', percent: 33.33, triggerKind: 'manual' },
          { label: 'c', percent: 33.34, triggerKind: 'manual' }
        ]
      },
      { db: env.appDb }
    );
    expect(odd.milestones.reduce((a, m) => a + m.amountMinor, 0)).toBe(100001);
    await expect(
      createSchedule(
        ctx.ownerA(),
        {
          totalMinor: 1000,
          milestones: [
            { label: 'a', amountMinor: 400, triggerKind: 'manual' },
            { label: 'b', amountMinor: 500, triggerKind: 'manual' }
          ]
        },
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('SPEC-3-06-A2: activation is refused when the milestones differ from the contract total', async () => {
    const s = await schedule();
    const edited = await updateDraftSchedule(
      ctx.ownerA(),
      s.schedule.id,
      [
        { label: 'Deposit', amountMinor: 300_000, triggerKind: 'manual' },
        { label: 'Rest', amountMinor: 600_000, triggerKind: 'manual' }
      ],
      { db: env.appDb }
    );
    expect(edited.sumMatches).toBe(false);
    await expect(
      activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // The database refuses it as well, whatever the service does.
    await expect(
      env.tdb.admin`update payment_schedules set status = 'active' where id = ${s.schedule.id}`
    ).rejects.toThrow(/milestones total/);
    await updateDraftSchedule(
      ctx.ownerA(),
      s.schedule.id,
      [
        { label: 'Deposit', amountMinor: 300_000, triggerKind: 'manual' },
        { label: 'Rest', amountMinor: 700_000, triggerKind: 'manual' }
      ],
      { db: env.appDb }
    );
    const active = await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(active.schedule.status).toBe('active');
    await expect(
      activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      activateSchedule(ctx.staffA(), s.schedule.id, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('SPEC-3-06-A5: a milestone with an issued invoice cannot be edited', async () => {
    const s = await schedule();
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    const due = await markMilestoneDue(ctx.ownerA(), s.schedule.id, s.milestones[0]!.id, {
      db: env.appDb
    });
    const m = due.milestones[0]!;
    expect(m.status).toBe('due');
    expect(m.invoiceId).not.toBeNull();
    await issueInvoice(ctx.ownerA(), m.invoiceId!, { db: env.appDb, now: NOON });
    expect(
      (await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb })).milestones[0]!.status
    ).toBe('invoiced');
    await expect(
      updateMilestone(ctx.ownerA(), s.schedule.id, m.id, { amountMinor: 1 }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      env.tdb.admin`update schedule_milestones set amount_minor = 5 where id = ${m.id}`
    ).rejects.toThrow(/cannot be edited/);
    // An untouched milestone can still be edited, as long as the total holds.
    await expect(
      updateMilestone(
        ctx.ownerA(),
        s.schedule.id,
        s.milestones[1]!.id,
        { amountMinor: 1 },
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await updateMilestone(
      ctx.ownerA(),
      s.schedule.id,
      s.milestones[1]!.id,
      { label: 'Materials on site' },
      { db: env.appDb }
    );
  });

  it('SPEC-3-06-A6: the date trigger marks a milestone due once', async () => {
    const s = await schedule({ kind: 'on_date', dueOn: '2026-10-26' });
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    // The deposit is manual; only the date milestone moves. 12:00 Pacific on 26 October.
    expect(
      await runDateTriggers(IDS.tenantA, { db: env.appDb, now: new Date('2026-10-25T19:00:00Z') })
    ).toBe(0);
    expect(await runDateTriggers(IDS.tenantA, { db: env.appDb, now: NOON })).toBe(1);
    expect(await runDateTriggers(IDS.tenantA, { db: env.appDb, now: NOON })).toBe(0);
    const after = await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(after.milestones[1]!.status).toBe('due');
    const drafts = await env.tdb
      .admin`select count(*)::int as n from invoices where schedule_milestone_id = ${after.milestones[1]!.id}`;
    expect(drafts[0]!.n).toBe(1);
  });

  it("SPEC-3-06-A7 (part): a milestone cannot point at another tenant's stage or invoice", async () => {
    const s = await schedule();
    const [other] = await env.tdb
      .admin`select id from pipeline_stages where tenant_id = ${IDS.tenantB} limit 1`;
    await expect(
      env.tdb
        .admin`update schedule_milestones set trigger_stage_id = ${other!.id} where id = ${s.milestones[1]!.id}`
    ).rejects.toThrow(/foreign key|violates/);
    const [otherInv] = await env.tdb
      .admin`select id from invoices where tenant_id = ${IDS.tenantB} limit 1`;
    await expect(
      env.tdb
        .admin`update schedule_milestones set invoice_id = ${otherInv!.id} where id = ${s.milestones[1]!.id}`
    ).rejects.toThrow(/foreign key|violates/);
    await expect(
      createSchedule(
        ctx.ownerA(),
        {
          totalMinor: 1000,
          milestones: [
            { label: 'x', amountMinor: 1000, triggerKind: 'on_stage', triggerStageId: other!.id }
          ]
        },
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // Tenant B cannot read tenant A's schedule through the service.
    await env.tdb
      .admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantB}, 'invoices', true) on conflict (tenant_id, module_key) do update set enabled = true`;
    await expect(getSchedule(ctx.ownerB(), s.schedule.id, { db: env.appDb })).rejects.toMatchObject(
      { code: 'NOT_FOUND' }
    );
  });

  it('SPEC-3-06-A9: a milestone whose trigger stage was removed is flagged and the stage handler does not throw', async () => {
    const stageId = await stage('Materials');
    const s = await schedule({ kind: 'on_stage', stageId });
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    await env.tdb.admin`delete from pipeline_stages where id = ${stageId}`;
    const after = await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(after.milestones[1]!.triggerStageMissing).toBe(true);
    expect(after.milestones[1]!.triggerStageId).toBeNull();
    const [deal] = await env.tdb
      .admin`select id from deals where tenant_id = ${IDS.tenantA} limit 1`;
    const n = await withTenant(
      { tenantId: IDS.tenantA, role: 'system' },
      (tx) => onDealStageChangedTx(tx, deal!.id, crypto.randomUUID()),
      { db: env.appDb }
    );
    expect(n).toBe(0);
  });

  it('cancel marks open milestones canceled and lists the open invoices without voiding them', async () => {
    const s = await schedule();
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    await markMilestoneDue(ctx.ownerA(), s.schedule.id, s.milestones[0]!.id, { db: env.appDb });
    const out = await cancelSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(out.schedule.status).toBe('canceled');
    expect(out.milestones.map((m) => m.status)).toEqual(['canceled', 'canceled']);
    expect(out.openInvoiceIds).toHaveLength(1);
    expect(
      (await getInvoice(ctx.ownerA(), out.openInvoiceIds[0]!, { db: env.appDb })).invoice.status
    ).toBe('draft');
  });

  it('paying a milestone invoice marks it paid, and the last one completes the schedule', async () => {
    const s = await schedule();
    await activateSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    for (const m of s.milestones) {
      const due = await markMilestoneDue(ctx.ownerA(), s.schedule.id, m.id, { db: env.appDb });
      const row = due.milestones.find((x) => x.id === m.id)!;
      const inv = await issueInvoice(ctx.ownerA(), row.invoiceId!, { db: env.appDb, now: NOON });
      await recordManualPayment(
        ctx.ownerA(),
        inv.invoice.id,
        { amountMinor: m.amountMinor, method: 'check', idempotencyKey: `pay-${m.id}-abcd` },
        { db: env.appDb }
      );
    }
    const done = await getSchedule(ctx.ownerA(), s.schedule.id, { db: env.appDb });
    expect(done.milestones.map((m) => m.status)).toEqual(['paid', 'paid']);
    expect(done.schedule.status).toBe('completed');
  });
});
