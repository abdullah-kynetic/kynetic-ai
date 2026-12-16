import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import {
  applyVerifiedPayment,
  checkInvoiceReturn,
  createInvoice,
  getInvoice,
  getPublicInvoice,
  issueInvoice,
  recordManualPayment,
  requestRefund,
  sendInvoice,
  updateInvoice,
  voidInvoice
} from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../../helpers/fixtures';
import {
  GATE_OPEN,
  LINE,
  newCustomer,
  NIGHT,
  NOON,
  setupMoney,
  type MoneyEnv
} from '../../helpers/money';
import { StubProcessor, stubCtx } from '../../helpers/stub-payments';

let env: MoneyEnv;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
const stub = new StubProcessor();
const provider = () => ({ adapter: stub, ctx: stubCtx(IDS.tenantA) });
const CONN = stubCtx(IDS.tenantA).connectionId;
let seq = 0;
const key = () => `idem-key-${++seq}-abcdef`;

beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

async function issued(
  opts: { online?: boolean; total?: number; consent?: 'sms' | 'email' | null } = {}
) {
  const contactId = await newCustomer(env, {
    consent: opts.consent === undefined ? 'email' : opts.consent
  });
  const inv = await createInvoice(
    ctx.ownerA(),
    { contactId, lines: [{ ...LINE, unitPriceMinor: opts.total ?? 100000 }] },
    { db: env.appDb }
  );
  const out = await issueInvoice(ctx.ownerA(), inv.invoice.id, {
    db: env.appDb,
    now: NOON,
    paymentsEnabled: true,
    ...(opts.online ? { provider: provider() } : {})
  });
  return out.invoice;
}
/** Debit minus credit for one account across everything the invoice caused. */
const accountNet = async (invoiceId: string, account: string) => {
  const r = await env.tdb
    .admin`select coalesce(sum(case when e.side = 'debit' then e.amount_minor else -e.amount_minor end), 0)::int as net
    from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
    where e.account = ${account}
      and (t.source_id = ${invoiceId} or t.source_id in (select id from payments where invoice_id = ${invoiceId})
       or t.source_id in (select id from refunds where invoice_id = ${invoiceId}))`;
  return r[0]!.net as number;
};

describe('SPEC-3-05 invoices', () => {
  it('issue freezes the invoice, assigns a number, posts the receivable, and creates the link when online', async () => {
    const inv = await issued({ online: true });
    expect(inv.status).toBe('sent');
    expect(inv.number).toMatch(/^INV-\d{4}$/);
    expect(inv.paymentUrl).toMatch(/^https:\/\/stub\.pay\.invalid\//);
    await expect(
      updateInvoice(ctx.ownerA(), inv.id, { dueOn: '2026-12-01' }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      env.tdb.admin`update invoices set total_minor = 5, subtotal_minor = 5 where id = ${inv.id}`
    ).rejects.toThrow(/cannot be edited/);
    const l = await env.tdb
      .admin`select account, side, amount_minor from ledger_entries e join ledger_transactions t on t.id = e.transaction_id where t.idempotency_key = ${`inv:${inv.id}:issued`} order by account`;
    expect(l.map((r) => [r.account, r.side, Number(r.amount_minor)])).toEqual([
      ['receivable', 'debit', 100000],
      ['revenue', 'credit', 100000]
    ]);
  });

  it('a processor link fails closed: a failing adapter leaves the invoice a draft, and PAYMENTS_ENABLED is required', async () => {
    const contactId = await newCustomer(env, { consent: 'email' });
    const inv = await createInvoice(ctx.ownerA(), { contactId, lines: [LINE] }, { db: env.appDb });
    await expect(
      issueInvoice(ctx.ownerA(), inv.invoice.id, {
        db: env.appDb,
        provider: provider(),
        paymentsEnabled: false
      })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    const broken = new StubProcessor();
    broken.createPaymentRequest = async () => {
      throw new Error('down');
    };
    await expect(
      issueInvoice(ctx.ownerA(), inv.invoice.id, {
        db: env.appDb,
        paymentsEnabled: true,
        provider: { adapter: broken, ctx: stubCtx(IDS.tenantA) }
      })
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    expect((await getInvoice(ctx.ownerA(), inv.invoice.id, { db: env.appDb })).invoice.status).toBe(
      'draft'
    );
  });

  it('SPEC-3-05-A3: the return redirect never changes state; only the verified event does', async () => {
    const inv = await issued({ online: true });
    const sendRes = await sendInvoice(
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
    expect(sendRes.status).toBe('sent');
    const token = (sendRes as { url: string }).url.split('/i/')[1]!;
    const before = await env.tdb.admin`select * from invoices where id = ${inv.id}`;
    const ret = await checkInvoiceReturn(token, { db: env.appDb });
    expect(ret).toEqual({ state: 'checking', balanceMinor: 100000 });
    await checkInvoiceReturn(token, { db: env.appDb });
    const after = await env.tdb.admin`select * from invoices where id = ${inv.id}`;
    expect(after[0]).toEqual(before[0]);
    expect(
      (
        await env.tdb.admin`select count(*)::int as n from payments where invoice_id = ${inv.id}`
      )[0]!.n
    ).toBe(0);
    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: inv.id,
        connectionId: CONN,
        providerExternalId: 'pi_1',
        amountMinor: 100000,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
    expect(await checkInvoiceReturn(token, { db: env.appDb })).toEqual({
      state: 'paid',
      balanceMinor: 0
    });
    // A repeat of the same event changes nothing.
    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: inv.id,
        connectionId: CONN,
        providerExternalId: 'pi_1',
        amountMinor: 100000,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
    expect(
      (
        await env.tdb.admin`select count(*)::int as n from payments where invoice_id = ${inv.id}`
      )[0]!.n
    ).toBe(1);
    // Wrong currency is refused.
    await expect(
      applyVerifiedPayment(
        IDS.tenantA,
        {
          invoiceId: inv.id,
          connectionId: CONN,
          providerExternalId: 'pi_2',
          amountMinor: 5,
          currency: 'EUR',
          occurredAt: NOON.toISOString()
        },
        { db: env.appDb }
      )
    ).rejects.toThrow();
  });

  it('the public page shows the pay link or the pay-directly note, and a view moves the invoice to viewed', async () => {
    const online = await issued({ online: true });
    const manual = await issued();
    const send = async (id: string) => {
      const r = await sendInvoice(
        ctx.ownerA(),
        id,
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
      return (r as { url: string }).url.split('/i/')[1]!;
    };
    const a = await getPublicInvoice(await send(online.id), { db: env.appDb });
    expect(a).toMatchObject({ state: 'open', payDirectly: false, balanceMinor: 100000 });
    expect(a!.paymentUrl).toMatch(/stub\.pay\.invalid/);
    const b = await getPublicInvoice(await send(manual.id), { db: env.appDb });
    expect(b).toMatchObject({ paymentUrl: null, payDirectly: true });
    expect((await getInvoice(ctx.ownerA(), manual.id, { db: env.appDb })).invoice.status).toBe(
      'viewed'
    );
    expect(await getPublicInvoice('nope', { db: env.appDb })).toBeNull();
  });

  it('SPEC-3-05-A4: a partial payment then a second reaches paid; an overpayment is flagged and never refunded', async () => {
    const inv = await issued({ total: 100000 });
    const p1 = await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      { amountMinor: 40000, method: 'check', reference: '1001', idempotencyKey: key() },
      { db: env.appDb }
    );
    expect(p1.invoice.status).toBe('partially_paid');
    expect(p1.invoice.amountPaidMinor).toBe(40000);
    const p2 = await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      { amountMinor: 60000, method: 'cash', idempotencyKey: key() },
      { db: env.appDb }
    );
    expect(p2.invoice.status).toBe('paid');
    expect(p2.invoice.paidAt).not.toBeNull();
    expect(await accountNet(inv.id, 'receivable')).toBe(0);
    expect(await accountNet(inv.id, 'manual_cash')).toBe(100000);
    // Manual cannot exceed the balance.
    await expect(
      recordManualPayment(
        ctx.ownerA(),
        inv.id,
        { amountMinor: 1, method: 'cash', idempotencyKey: key() },
        { db: env.appDb }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    // A verified processor event above the balance is recorded and flagged.
    const online = await issued({ online: true, total: 50000 });
    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: online.id,
        connectionId: CONN,
        providerExternalId: 'pi_over',
        amountMinor: 60000,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
    const after = (await getInvoice(ctx.ownerA(), online.id, { db: env.appDb })).invoice;
    expect(after).toMatchObject({
      status: 'paid',
      amountPaidMinor: 50000,
      overpaidMinor: 10000,
      amountRefundedMinor: 0
    });
    expect(
      (
        await env.tdb.admin`select count(*)::int as n from refunds where invoice_id = ${online.id}`
      )[0]!.n
    ).toBe(0);
    const note = await env.tdb
      .admin`select title from notifications where tenant_id = ${IDS.tenantA} and title like ${'%' + online.number + '%overpaid%'}`;
    expect(note).toHaveLength(1);
  });

  it('manual payments need an idempotency key and a repeat does not double-record', async () => {
    const inv = await issued();
    await expect(
      recordManualPayment(
        ctx.ownerA(),
        inv.id,
        { amountMinor: 100, method: 'cash', idempotencyKey: 'x' },
        { db: env.appDb }
      )
    ).rejects.toThrow();
    const k = key();
    await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      { amountMinor: 1000, method: 'cash', idempotencyKey: k },
      { db: env.appDb }
    );
    const again = await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      { amountMinor: 1000, method: 'cash', idempotencyKey: k },
      { db: env.appDb }
    );
    expect(again.created).toBe(false);
    expect((await getInvoice(ctx.ownerA(), inv.id, { db: env.appDb })).payments).toHaveLength(1);
  });

  it('SPEC-3-05-A5: a refund over the payment, by staff, by a service token or with a wrong typed amount is refused', async () => {
    const inv = await issued({ online: true, total: 100000 });
    await applyVerifiedPayment(
      IDS.tenantA,
      {
        invoiceId: inv.id,
        connectionId: CONN,
        providerExternalId: 'pi_r',
        amountMinor: 100000,
        currency: 'USD',
        occurredAt: NOON.toISOString()
      },
      { db: env.appDb }
    );
    const [pay] = (await getInvoice(ctx.ownerA(), inv.id, { db: env.appDb })).payments;
    const body = (over: object = {}) => ({
      paymentId: pay!.id,
      amountMinor: 1000,
      confirmAmountMinor: 1000,
      reason: 'test',
      idempotencyKey: key(),
      ...over
    });
    const d = { db: env.appDb, refundsEnabled: true, provider: provider() };
    await expect(
      requestRefund(
        ctx.ownerA(),
        inv.id,
        body({ amountMinor: 100001, confirmAmountMinor: 100001 }),
        d
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(requestRefund(ctx.staffA(), inv.id, body(), d)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      requestRefund({ tenantId: IDS.tenantA, role: 'system' }, inv.id, body(), d)
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      requestRefund({ tenantId: IDS.tenantA, role: 'owner' }, inv.id, body(), d)
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      requestRefund(ctx.ownerA(), inv.id, body({ confirmAmountMinor: 999 }), d)
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      requestRefund(ctx.ownerA(), inv.id, body(), { ...d, refundsEnabled: false })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(stub.refunds).toHaveLength(0);
    await expect(voidInvoice(ctx.staffA(), inv.id, { db: env.appDb })).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
  });

  it('SPEC-3-05-A6: a gate refusal (no consent, quiet hours, kill switch) blocks the send and records the decision', async () => {
    sms.sent.length = 0;
    email.sent.length = 0;
    const noConsent = await issued({ consent: null });
    const quiet = await issued({ consent: 'sms' });
    const d = (over: object = {}) => ({
      db: env.appDb,
      now: NOON,
      gate: GATE_OPEN,
      emailProvider: email,
      smsProvider: sms,
      flagEnabled: true,
      ...over
    });
    expect(await sendInvoice(ctx.ownerA(), noConsent.id, { channel: 'sms' }, d())).toMatchObject({
      status: 'blocked'
    });
    expect(
      await sendInvoice(ctx.ownerA(), quiet.id, { channel: 'sms' }, d({ now: NIGHT }))
    ).toMatchObject({ status: 'blocked' });
    expect(
      await sendInvoice(ctx.ownerA(), quiet.id, { channel: 'sms' }, d({ flagEnabled: false }))
    ).toMatchObject({ status: 'blocked', reason: 'flag_off' });
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    const rows = await env.tdb
      .admin`select gate_decision from invoice_deliveries where invoice_id in (${noConsent.id}, ${quiet.id})`;
    expect(rows.length).toBe(2);
    expect(rows.every((r) => r.gate_decision.status === 'blocked')).toBe(true);
    // The links were revoked, so a refused send leaves nothing live.
    const live = await env.tdb
      .admin`select count(*)::int as n from invoice_links where invoice_id in (${noConsent.id}, ${quiet.id}) and revoked_at is null`;
    expect(live[0]!.n).toBe(0);
  });

  it('SPEC-3-05-A7: invoice numbers are gapless and unique under 20 concurrent issues', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      ids.push(
        (await createInvoice(ctx.ownerA(), { lines: [LINE] }, { db: env.appDb })).invoice.id
      );
    }
    const before = (
      await env.tdb
        .admin`select coalesce(max(last_value), 0)::int as n from doc_counters where tenant_id = ${IDS.tenantA} and kind = 'invoice'`
    )[0]!.n as number;
    const out = await Promise.all(
      ids.map((id) => issueInvoice(ctx.ownerA(), id, { db: env.appDb, now: NOON }))
    );
    const nums = out.map((o) => Number(o.invoice.number!.slice(4))).sort((a, b) => a - b);
    expect(new Set(nums).size).toBe(20);
    expect(nums).toEqual(Array.from({ length: 20 }, (_, i) => before + 1 + i));
  });

  it('SPEC-3-05-A10: void with a succeeded payment is refused; void after a full refund works and the ledger nets to zero', async () => {
    const inv = await issued({ total: 30000 });
    const paid = await recordManualPayment(
      ctx.ownerA(),
      inv.id,
      { amountMinor: 30000, method: 'cash', idempotencyKey: key() },
      { db: env.appDb }
    );
    await expect(voidInvoice(ctx.ownerA(), inv.id, { db: env.appDb })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await requestRefund(
      ctx.ownerA(),
      inv.id,
      {
        paymentId: paid.payment.id,
        amountMinor: 30000,
        confirmAmountMinor: 30000,
        reason: 'job canceled',
        idempotencyKey: key()
      },
      { db: env.appDb, refundsEnabled: true }
    );
    const v = await voidInvoice(ctx.ownerA(), inv.id, { db: env.appDb });
    expect(v.invoice.status).toBe('void');
    expect(await accountNet(inv.id, 'receivable')).toBe(0);
    expect(await accountNet(inv.id, 'revenue')).toBe(0);
    const net = await env.tdb
      .admin`select account, sum(case when side = 'debit' then amount_minor else -amount_minor end)::int as n
      from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
      where t.source_id in (${inv.id}, ${paid.payment.id}) or t.source_id in (select id from refunds where invoice_id = ${inv.id})
      group by account having sum(case when side = 'debit' then amount_minor else -amount_minor end) <> 0`;
    expect(net).toEqual([]);
  });

  it('voiding an unpaid issued invoice posts a reversing entry and revokes its links', async () => {
    const inv = await issued();
    await sendInvoice(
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
    await voidInvoice(ctx.ownerA(), inv.id, { db: env.appDb });
    expect(await accountNet(inv.id, 'receivable')).toBe(0);
    expect(await accountNet(inv.id, 'revenue')).toBe(0);
    const live = await env.tdb
      .admin`select count(*)::int as n from invoice_links where invoice_id = ${inv.id} and revoked_at is null`;
    expect(live[0]!.n).toBe(0);
    expect(await getPublicInvoice('x', { db: env.appDb })).toBeNull();
  });
});
