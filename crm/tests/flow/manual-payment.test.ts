import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvoice, getInvoice, issueInvoice, recordManualPayment } from '@/server/invoices';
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

describe('SPEC-3-05 flow: manual payment', () => {
  it('SPEC-3-05-A9: a manual payment is recorded, labeled unverified, and posted with verified=false', async () => {
    const contactId = await newCustomer(env, { consent: null });
    const draft = await createInvoice(
      ctx.ownerA(),
      { contactId, lines: [LINE] },
      { db: env.appDb }
    );
    const inv = (await issueInvoice(ctx.ownerA(), draft.invoice.id, { db: env.appDb, now: NOON }))
      .invoice;
    expect(inv.paymentUrl).toBeNull(); // Manual issues no link
    const p = await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      {
        amountMinor: inv.totalMinor,
        method: 'check',
        reference: 'Check 1042',
        receivedAt: NOON.toISOString(),
        idempotencyKey: 'manual-flow-1'
      },
      { db: env.appDb }
    );
    expect(p.payment).toMatchObject({ verified: false, method: 'check', reference: 'Check 1042' });
    const detail = await getInvoice(ctx.ownerA(), inv.id, { db: env.appDb });
    expect(detail.invoice.status).toBe('paid');
    const rows = await env.tdb
      .admin`select t.verified, e.account, e.side from ledger_transactions t join ledger_entries e on e.transaction_id = t.id where t.source_id = ${p.payment.id} order by e.account`;
    expect(rows.map((r) => [r.account, r.side, r.verified])).toEqual([
      ['manual_cash', 'debit', false],
      ['receivable', 'credit', false]
    ]);
    // Manual money never lands in processor cash.
    const cash = await env.tdb
      .admin`select count(*)::int as n from ledger_entries e join ledger_transactions t on t.id = e.transaction_id where e.account = 'processor_cash' and t.source_id = ${p.payment.id}`;
    expect(cash[0]!.n).toBe(0);
    // Staff without a user (a service token) cannot record one.
    await expect(
      recordManualPayment(
        { tenantId: ctx.ownerA().tenantId, role: 'system' },
        inv.id,
        { amountMinor: 1, method: 'cash', idempotencyKey: 'manual-flow-2' },
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
