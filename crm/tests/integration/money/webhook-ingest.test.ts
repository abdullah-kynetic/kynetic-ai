import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  ingestMoneyWebhook,
  MAX_MONEY_ATTEMPTS,
  processMoneyEvent,
  replayMoneyWebhook
} from '@/server/billing/money-webhooks';
import { signStripePayload } from '@/server/billing/signature';
import { postTransaction } from '@/server/billing/ledger';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
let workerDb!: ReturnType<typeof createDb>;
const BOOKS = IDS.tenantA;
const CLIENT = IDS.tenantB;
const SECRET = 'whsec_test_only';
const NOW = 1_800_000_000;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  const [plan] =
    await db.admin`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days)
    values (${CLIENT}, 'test plan', 0, 0, 3) returning id`;
  await db.admin`insert into billing_subscriptions (tenant_id, plan_id, stripe_customer_id, state)
    values (${CLIENT}, ${plan!.id}, 'cus_B', 'active')`;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

let seq = 0;
const evt = (
  type: string,
  object: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) => ({
  id: `evt_${++seq}`,
  type,
  created: NOW,
  livemode: false,
  data: { object },
  ...extra
});
const send = (event: object, opts: { secret?: string; ts?: number } = {}) => {
  const raw = JSON.stringify(event);
  return ingestMoneyWebhook({
    rawBody: raw,
    signatureHeader: signStripePayload(raw, opts.secret ?? SECRET, opts.ts ?? NOW),
    secrets: [SECRET],
    nowSec: NOW,
    db: appDb
  });
};
const deps = { db: workerDb, booksTenantId: BOOKS };
let deadId = '';
const count = async (sql: string) => Number((await db.admin.unsafe(sql))[0]!.n);

describe('SPEC-3-01 money webhook ingest', () => {
  it('SPEC-3-01-A1 a forged signature is rejected and stores nothing', async () => {
    const before = await count('select count(*) n from webhook_events');
    const r = await send(evt('invoice.paid', { id: 'in_x', customer: 'cus_B' }), {
      secret: 'wrong'
    });
    expect(r).toEqual({ status: 'rejected', reason: 'mismatch' });
    expect(await count('select count(*) n from webhook_events')).toBe(before);
  });

  it('SPEC-3-01-A2 a stale timestamp is rejected', async () => {
    const r = await send(evt('invoice.paid', { id: 'in_x', customer: 'cus_B' }), { ts: NOW - 301 });
    expect(r).toMatchObject({ status: 'rejected', reason: 'stale' });
  });

  it('SPEC-3-01-A3 a duplicate event id gives one row and one queued job', async () => {
    const e = evt('invoice.created', {
      id: 'in_dup',
      customer: 'cus_B',
      amount_due: 100
    });
    const first = await send(e);
    const second = await send(e);
    expect(first.status).toBe('accepted');
    expect(second).toEqual({ status: 'duplicate' });
    expect(await count(`select count(*) n from webhook_events where external_id = '${e.id}'`)).toBe(
      1
    );
    expect(
      await count(
        `select count(*) n from pgboss.job where name = 'webhook.process' and data->>'webhookEventId' = '${(first as { id: string }).id}'`
      )
    ).toBe(1);
  });

  it('SPEC-3-01-A7 a live-mode event is stored ignored, never queued and never applied', async () => {
    const e = evt(
      'invoice.paid',
      { id: 'in_live', customer: 'cus_B', amount_due: 900, amount_paid: 900 },
      { livemode: true }
    );
    const r = await send(e);
    expect(r.status).toBe('ignored_live');
    const id = (r as { id: string }).id;
    expect((await db.admin`select status from webhook_events where id = ${id}`)[0]!.status).toBe(
      'ignored'
    );
    expect(
      await count(`select count(*) n from pgboss.job where data->>'webhookEventId' = '${id}'`)
    ).toBe(0);
    expect(await processMoneyEvent(id, deps)).toBe('ignored');
    expect(
      await count(`select count(*) n from billing_invoices where stripe_invoice_id = 'in_live'`)
    ).toBe(0);
  });

  it('SPEC-3-01-A4 any delivery order of three events leaves the same invoice and ledger rows', async () => {
    const perms = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
      [1, 0, 2]
    ];
    const results: string[] = [];
    for (const [pi, perm] of perms.entries()) {
      const inv = `in_perm_${pi}`;
      const mk = [
        () =>
          evt('invoice.created', {
            id: inv,
            customer: 'cus_B',
            amount_due: 700,
            amount_paid: 0,
            status: 'open'
          }),
        () =>
          evt('invoice.finalized', {
            id: inv,
            customer: 'cus_B',
            amount_due: 700,
            amount_paid: 0,
            status: 'open'
          }),
        () =>
          evt('invoice.paid', {
            id: inv,
            customer: 'cus_B',
            amount_due: 700,
            amount_paid: 700,
            status: 'paid',
            charge: `ch_${pi}`
          })
      ];
      for (const i of perm) {
        const r = await send(mk[i]!());
        await processMoneyEvent((r as { id: string }).id, deps);
      }
      const invoice = (
        await db.admin`select status, amount_paid_minor::int as paid from billing_invoices where stripe_invoice_id = ${inv}`
      )[0]!;
      const ledger =
        await db.admin`select e.account, e.side, e.amount_minor::int as amt from ledger_entries e
        join ledger_transactions t on t.id = e.transaction_id where t.idempotency_key like ${`inv:${inv}:%`} order by e.account, e.side`;
      results.push(JSON.stringify({ invoice, ledger }));
    }
    expect(new Set(results).size).toBe(1);
    expect(JSON.parse(results[0]!).invoice).toEqual({
      status: 'paid',
      paid: 700
    });
  });

  it('SPEC-3-01-A5 an unknown account writes no money rows, retries, then goes dead with a status', async () => {
    const e = evt('invoice.paid', {
      id: 'in_unk',
      customer: 'cus_NOBODY',
      amount_due: 500,
      amount_paid: 500
    });
    const id = ((await send(e)) as { id: string }).id;
    const ledgerBefore = await count('select count(*) n from ledger_transactions');
    await expect(processMoneyEvent(id, deps)).rejects.toThrow('unrouted');
    expect((await db.admin`select status from webhook_events where id = ${id}`)[0]!.status).toBe(
      'unrouted'
    );
    for (let i = 1; i < MAX_MONEY_ATTEMPTS; i++)
      await expect(processMoneyEvent(id, deps)).rejects.toThrow();
    const row = (
      await db.admin`select status, dead_at, attempts from webhook_events where id = ${id}`
    )[0]!;
    expect(row.status).toBe('dead');
    expect(row.dead_at).not.toBeNull();
    expect(await count('select count(*) n from ledger_transactions')).toBe(ledgerBefore);
    deadId = id;
  });

  it('SPEC-3-01-A6 replaying a dead event after the connection exists applies it once; a second replay without force is refused', async () => {
    const id = deadId;
    const [plan] = await db.admin`select id from billing_plans where tenant_id = ${CLIENT} limit 1`;
    await db.admin`insert into billing_subscriptions (tenant_id, plan_id, stripe_customer_id, state)
      values (${CLIENT}, ${plan!.id}, 'cus_NOBODY', 'active')`;
    expect(
      await replayMoneyWebhook({
        webhookEventId: id,
        requestedBy: IDS.admin,
        reason: 'connection created',
        db: workerDb
      })
    ).toEqual({ replayed: true });
    expect(await processMoneyEvent(id, deps)).toBe('processed');
    expect(
      await count(
        `select count(*) n from ledger_transactions where idempotency_key like 'inv:in_unk:%'`
      )
    ).toBe(2);
    expect(
      await replayMoneyWebhook({
        webhookEventId: id,
        requestedBy: IDS.admin,
        reason: 'again',
        db: workerDb
      })
    ).toEqual({ replayed: false });
    expect(
      await count(`select count(*) n from webhook_replays where webhook_event_id = '${id}'`)
    ).toBe(1);
  });

  it('SPEC-3-01-A10 redelivery after the ledger write adds zero ledger rows', async () => {
    const e = evt('invoice.paid', {
      id: 'in_crash',
      customer: 'cus_B',
      amount_due: 250,
      amount_paid: 250,
      charge: 'ch_crash'
    });
    const id = ((await send(e)) as { id: string }).id;
    // Simulate the worker dying after the ledger write but before processed_at.
    await withTenant(
      { tenantId: BOOKS, role: 'system' },
      (tx) =>
        postTransaction(tx, {
          tenantId: BOOKS,
          kind: 'payment',
          sourceType: 'stripe_invoice',
          idempotencyKey: 'inv:in_crash:paid',
          occurredAt: new Date(NOW * 1000).toISOString(),
          verified: true,
          memo: 'ch_crash',
          entries: [
            { account: 'processor_cash', side: 'debit', amountMinor: 250 },
            { account: 'receivable', side: 'credit', amountMinor: 250 }
          ]
        }),
      { db: workerDb }
    );
    const before = await count('select count(*) n from ledger_entries');
    await processMoneyEvent(id, deps);
    // Only the missing "issued" leg is added (2 entries); the paid leg is not doubled.
    expect(await count('select count(*) n from ledger_entries')).toBe(before + 2);
    await processMoneyEvent(id, deps);
    expect(await count('select count(*) n from ledger_entries')).toBe(before + 2);
  });

  it('SPEC-3-02-A5 a failed payment moves the subscription to past_due and never suspends it', async () => {
    const e = evt('invoice.payment_failed', {
      id: 'in_fail',
      customer: 'cus_B',
      amount_due: 100,
      amount_paid: 0
    });
    await processMoneyEvent(((await send(e)) as { id: string }).id, deps);
    const s = (
      await db.admin`select state, past_due_since from billing_subscriptions where stripe_customer_id = 'cus_B'`
    )[0]!;
    expect(s.state).toBe('past_due');
    expect(s.past_due_since).not.toBeNull();
  });

  it('SPEC-3-07-A5 a refund posts offsetting entries, a repeat adds nothing, a second partial refund adds only the difference', async () => {
    const mk = (total: number) =>
      evt('charge.refunded', {
        id: 'ch_ref',
        customer: 'cus_B',
        amount_refunded: total
      });
    await processMoneyEvent(((await send(mk(100))) as { id: string }).id, deps);
    await processMoneyEvent(((await send(mk(100))) as { id: string }).id, deps);
    await processMoneyEvent(((await send(mk(250))) as { id: string }).id, deps);
    const n =
      await db.admin`select sum(e.amount_minor)::int as n from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
      where t.source_type = 'stripe_refund' and e.account = 'refunds'`;
    expect(n[0]!.n).toBe(250);
  });

  it('SPEC-3-01-A8 client roles cannot read webhook_events or webhook_replays', async () => {
    for (const table of ['webhook_events', 'webhook_replays']) {
      await expect(
        db.app.begin(async (t) => {
          await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.role', 'owner', true)`;
          return t.unsafe(`select count(*) from ${table}`);
        })
      ).rejects.toThrow();
    }
  });
});
