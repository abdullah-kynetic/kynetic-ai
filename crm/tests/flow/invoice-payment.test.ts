import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import {
  applyVerifiedPayment,
  createInvoice,
  getInvoice,
  getPublicInvoice,
  issueInvoice,
  sendInvoice,
  sendReceipt
} from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../helpers/fixtures';
import { GATE_OPEN, LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../helpers/money';
import { StubProcessor, stubCtx } from '../helpers/stub-payments';

let env: MoneyEnv;
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-3-05 flow: invoice payment', () => {
  it('SPEC-3-05-A2: issue, send (stub), pay via a verified event, invoice paid, ledger balanced, receipt sent once', async () => {
    const sms = new FakeSmsProvider();
    const email = new FakeEmailProvider();
    const stub = new StubProcessor();
    const contactId = await newCustomer(env, { consent: 'email' });
    const draft = await createInvoice(
      ctx.ownerA(),
      { contactId, taxRateBps: 825, dueOn: '2026-11-15', lines: [{ ...LINE, taxable: true }] },
      { db: env.appDb }
    );
    const issued = await issueInvoice(ctx.ownerA(), draft.invoice.id, {
      db: env.appDb,
      now: NOON,
      paymentsEnabled: true,
      provider: { adapter: stub, ctx: stubCtx(IDS.tenantA) }
    });
    const inv = issued.invoice;
    expect(inv.paymentUrl).toContain('stub.pay.invalid');
    const sent = await sendInvoice(
      ctx.ownerA(),
      inv.id,
      { channel: 'email' },
      {
        db: env.appDb,
        now: NOON,
        gate: GATE_OPEN,
        emailProvider: email,
        smsProvider: sms,
        flagEnabled: true
      }
    );
    expect(sent.status).toBe('sent');
    expect(email.sent).toHaveLength(1);
    const token = (sent as { url: string }).url.split('/i/')[1]!;
    expect((await getPublicInvoice(token, { db: env.appDb }))?.balanceMinor).toBe(inv.totalMinor);

    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: inv.id,
        connectionId: stubCtx(IDS.tenantA).connectionId,
        providerExternalId: 'pi_flow',
        amountMinor: inv.totalMinor,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
    const done = await getInvoice(ctx.ownerA(), inv.id, { db: env.appDb });
    expect(done.invoice).toMatchObject({
      status: 'paid',
      amountPaidMinor: inv.totalMinor,
      overpaidMinor: 0
    });
    expect(done.payments[0]).toMatchObject({ verified: true, method: 'card' });
    // Every ledger transaction of this invoice balances, and the money sits in processor cash.
    const bad = await env.tdb
      .admin`select t.id from ledger_transactions t join ledger_entries e on e.transaction_id = t.id
      where t.source_id in (${inv.id}, ${done.payments[0]!.id}) group by t.id
      having sum(case when e.side = 'debit' then e.amount_minor else -e.amount_minor end) <> 0`;
    expect(bad).toEqual([]);
    const cash = await env.tdb
      .admin`select sum(e.amount_minor)::int as n, bool_and(t.verified) as v from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
      where e.account = 'processor_cash' and t.source_id = ${done.payments[0]!.id}`;
    expect(cash[0]).toMatchObject({ n: inv.totalMinor, v: true });
    const tax = await env.tdb
      .admin`select sum(amount_minor)::int as n from ledger_entries e join ledger_transactions t on t.id = e.transaction_id where e.account = 'tax_collected' and t.source_id = ${inv.id}`;
    expect(tax[0]!.n).toBe(inv.taxMinor);

    // One receipt, however many times the job runs.
    const d = {
      db: env.appDb,
      now: NOON,
      gate: GATE_OPEN,
      emailProvider: email,
      smsProvider: sms,
      flagEnabled: true
    };
    expect(await sendReceipt(IDS.tenantA, done.payments[0]!.id, d)).toBe('sent');
    expect(await sendReceipt(IDS.tenantA, done.payments[0]!.id, d)).toBe('already_sent');
    expect(email.sent).toHaveLength(2); // the invoice link and one receipt
    expect(await sendReceipt(IDS.tenantA, done.payments[0]!.id, { ...d, flagEnabled: false })).toBe(
      'flag_off'
    );
  });
});
