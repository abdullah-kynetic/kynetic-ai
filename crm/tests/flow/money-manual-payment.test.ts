import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createInvoice,
  getInvoice,
  issueInvoice,
  recordManualPayment,
  requestRefund
} from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { ctx } from '../helpers/fixtures';
import { LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../helpers/money';

let env: MoneyEnv;
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

async function paidManualInvoice(key: string) {
  const contactId = await newCustomer(env, { consent: null });
  const draft = await createInvoice(ctx.ownerA(), { contactId, lines: [LINE] }, { db: env.appDb });
  const inv = (await issueInvoice(ctx.ownerA(), draft.invoice.id, { db: env.appDb, now: NOON }))
    .invoice;
  const p = await recordManualPayment(
    ctx.ownerA(),
    inv.id,
    { amountMinor: inv.totalMinor, method: 'cash', idempotencyKey: key },
    { db: env.appDb }
  );
  return { inv, p };
}

describe('SPEC-3-03 flow: manual payment and refund', () => {
  it('SPEC-3-03-A7: the owner records a manual payment and the ledger entry has verified=false', async () => {
    const { p } = await paidManualInvoice('s303-a7-1');
    expect(p.payment.verified).toBe(false);
    const rows = await env.tdb
      .admin`select t.verified from ledger_transactions t where t.source_id = ${p.payment.id}`;
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.verified === false)).toBe(true);
  });

  it('SPEC-3-03-A9: a manual refund adds offsetting ledger entries and edits none', async () => {
    const { inv, p } = await paidManualInvoice('s303-a9-1');
    const before = await env.tdb
      .admin`select id, account, side, amount_minor from ledger_entries order by id`;
    await requestRefund(
      ctx.ownerA(),
      inv.id,
      {
        paymentId: p.payment.id,
        amountMinor: 1000,
        confirmAmountMinor: 1000,
        reason: 'Customer canceled the job',
        idempotencyKey: 's303-a9-refund-key'
      },
      { db: env.appDb, refundsEnabled: true, now: NOON }
    );
    const after = await env.tdb
      .admin`select id, account, side, amount_minor from ledger_entries order by id`;
    expect(after.length).toBe(before.length + 2);
    const priorIds = new Set(before.map((e) => e.id));
    const untouched = after.filter((e) => priorIds.has(e.id));
    expect(JSON.stringify(untouched)).toBe(JSON.stringify(before));
    const added = after.filter((e) => !priorIds.has(e.id));
    expect(added.map((e) => [e.account, e.side, Number(e.amount_minor)]).sort()).toEqual(
      [
        ['manual_cash', 'credit', 1000],
        ['refunds', 'debit', 1000]
      ].sort()
    );
    const d = await getInvoice(ctx.ownerA(), inv.id, { db: env.appDb });
    expect(d.invoice.amountRefundedMinor).toBe(1000);
  });
});
