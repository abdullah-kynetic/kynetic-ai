import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyVerifiedPayment,
  applyVerifiedRefund,
  createInvoice,
  getInvoice,
  issueInvoice,
  recordManualPayment,
  requestRefund
} from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../../helpers/fixtures';
import { LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../../helpers/money';
import { StubProcessor, stubCtx } from '../../helpers/stub-payments';

let env: MoneyEnv;
const stub = new StubProcessor();
const CONN = stubCtx(IDS.tenantA).connectionId;
let seq = 0;
const key = () => `refund-key-${++seq}-abcdef`;

beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

async function paidInvoice(online: boolean, total = 100000) {
  const contactId = await newCustomer(env, { consent: 'email' });
  const inv = await createInvoice(
    ctx.ownerA(),
    { contactId, lines: [{ ...LINE, unitPriceMinor: total }] },
    { db: env.appDb }
  );
  const issued = await issueInvoice(ctx.ownerA(), inv.invoice.id, {
    db: env.appDb,
    now: NOON,
    paymentsEnabled: true,
    ...(online ? { provider: { adapter: stub, ctx: stubCtx(IDS.tenantA) } } : {})
  });
  const id = issued.invoice.id;
  if (online) {
    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: id,
        connectionId: CONN,
        providerExternalId: `pi_${++seq}`,
        amountMinor: total,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
  } else {
    await recordManualPayment(
      ctx.ownerA(),
      id,
      { amountMinor: total, method: 'cash', idempotencyKey: key() },
      { db: env.appDb }
    );
  }
  const detail = await getInvoice(ctx.ownerA(), id, { db: env.appDb });
  return { id, payment: detail.payments[0]! };
}
const ledgerSnapshot = async () =>
  JSON.stringify(
    await env.tdb
      .admin`select t.id, t.idempotency_key, t.verified, e.account, e.side, e.amount_minor from ledger_transactions t
      join ledger_entries e on e.transaction_id = t.id where t.tenant_id = ${IDS.tenantA} order by t.id, e.account, e.side`
  );
const refundArgs = (paymentId: string, amountMinor: number) => ({
  paymentId,
  amountMinor,
  confirmAmountMinor: amountMinor,
  reason: 'Customer canceled the job',
  idempotencyKey: key()
});

describe('SPEC-3-05 refunds', () => {
  it('SPEC-3-05-A1: a manual refund adds offsetting entries (unverified) and edits no existing row', async () => {
    const { id, payment } = await paidInvoice(false);
    const before = await ledgerSnapshot();
    const payRow = JSON.stringify(
      (await env.tdb.admin`select * from payments where id = ${payment.id}`)[0]
    );
    const r = await requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 25000), {
      db: env.appDb,
      refundsEnabled: true,
      now: NOON
    });
    expect(r.status).toBe('succeeded');
    const after = JSON.parse(await ledgerSnapshot()) as {
      id: string;
      idempotency_key: string;
      verified: boolean;
      account: string;
      side: string;
      amount_minor: string;
    }[];
    const prior = JSON.parse(before) as typeof after;
    // Every earlier ledger row is still there, byte for byte.
    expect(after.filter((x) => prior.some((p) => p.id === x.id)).length).toBe(prior.length);
    const added = after.filter((x) => !prior.some((p) => p.id === x.id));
    expect(added.map((x) => [x.account, x.side, Number(x.amount_minor), x.verified])).toEqual(
      expect.arrayContaining([
        ['refunds', 'debit', 25000, false],
        ['manual_cash', 'credit', 25000, false]
      ])
    );
    expect(added).toHaveLength(2);
    // The payment row and the invoice totals were not edited.
    expect(
      JSON.stringify((await env.tdb.admin`select * from payments where id = ${payment.id}`)[0])
    ).toBe(payRow);
    const inv = (await getInvoice(ctx.ownerA(), id, { db: env.appDb })).invoice;
    expect(inv).toMatchObject({
      totalMinor: 100000,
      amountPaidMinor: 100000,
      amountRefundedMinor: 25000,
      status: 'paid'
    });
  });

  it('SPEC-3-05-A1: an online refund waits for the verified event; the ledger changes once', async () => {
    stub.refunds.length = 0;
    const { id, payment } = await paidInvoice(true);
    const before = await ledgerSnapshot();
    const r = await requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 40000), {
      db: env.appDb,
      refundsEnabled: true,
      provider: { adapter: stub, ctx: stubCtx(IDS.tenantA) }
    });
    expect(r.status).toBe('pending');
    expect(stub.refunds).toHaveLength(1);
    expect(stub.refunds[0]!.key).toBe(`refund-${r.id}`);
    expect(await ledgerSnapshot()).toBe(before); // nothing posted until the processor confirms
    await applyVerifiedRefund(
      IDS.tenantA,
      { refundId: r.id, occurredAt: NOON.toISOString() },
      { db: env.appDb }
    );
    await applyVerifiedRefund(
      IDS.tenantA,
      { refundId: r.id, occurredAt: NOON.toISOString() },
      { db: env.appDb }
    );
    const added = JSON.parse(await ledgerSnapshot()).length - JSON.parse(before).length;
    expect(added).toBe(2);
    const detail = await getInvoice(ctx.ownerA(), id, { db: env.appDb });
    expect(detail.refunds[0]!.status).toBe('succeeded');
    expect(detail.invoice.amountRefundedMinor).toBe(40000);
    const row = await env.tdb
      .admin`select t.verified, e.account from ledger_entries e join ledger_transactions t on t.id = e.transaction_id where t.idempotency_key = ${`refund:${r.id}`}`;
    expect(row.map((x) => [x.account, x.verified]).sort()).toEqual([
      ['processor_cash', true],
      ['refunds', true]
    ]);
  });

  it('refunds across several requests cannot exceed the payment, and a repeated request key returns the first', async () => {
    const { id, payment } = await paidInvoice(false, 50000);
    const d = { db: env.appDb, refundsEnabled: true, now: NOON };
    const first = refundArgs(payment.id, 30000);
    const a = await requestRefund(ctx.ownerA(), id, first, d);
    const again = await requestRefund(ctx.ownerA(), id, first, d);
    expect(again.id).toBe(a.id);
    await expect(
      requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 20001), d)
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 20000), d);
    expect(
      (await getInvoice(ctx.ownerA(), id, { db: env.appDb })).invoice.amountRefundedMinor
    ).toBe(50000);
  });

  it('a processor failure marks the refund failed, posts nothing and tells the owner', async () => {
    const { id, payment } = await paidInvoice(true);
    const before = await ledgerSnapshot();
    const broken = new StubProcessor();
    broken.failRefunds = true;
    await expect(
      requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 1000), {
        db: env.appDb,
        refundsEnabled: true,
        provider: { adapter: broken, ctx: stubCtx(IDS.tenantA) }
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect(await ledgerSnapshot()).toBe(before);
    const detail = await getInvoice(ctx.ownerA(), id, { db: env.appDb });
    expect(detail.refunds[0]!.status).toBe('failed');
    expect(detail.invoice.amountRefundedMinor).toBe(0);
    const n = await env.tdb
      .admin`select count(*)::int as n from notifications where tenant_id = ${IDS.tenantA} and title = 'A refund failed'`;
    expect(n[0]!.n).toBeGreaterThanOrEqual(1);
    // The failed amount can be tried again.
    await requestRefund(ctx.ownerA(), id, refundArgs(payment.id, 1000), {
      db: env.appDb,
      refundsEnabled: true,
      provider: { adapter: stub, ctx: stubCtx(IDS.tenantA) }
    });
  });
});
