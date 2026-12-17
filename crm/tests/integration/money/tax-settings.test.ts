import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createInvoice,
  getInvoice,
  issueInvoice,
  recordManualPayment,
  requestRefund
} from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { createQuote, sendQuote } from '@/server/quotes';
import { getTaxSettings, updateTaxSettings } from '@/server/tax';
import { ctx, IDS } from '../../helpers/fixtures';
import { GATE_OPEN, LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../../helpers/money';

// SPEC-3-10: no tax rate is ever assumed; the owner accepts the tax note before tax goes out; typed tax
// posts to tax_collected and a refund gives it back.

let env: MoneyEnv;
const owner = ctx.ownerA();
const opts = () => ({ db: env.appDb });

async function taxedInvoice() {
  const contactId = await newCustomer(env, { consent: 'email' });
  return createInvoice(
    owner,
    { contactId, taxRateBps: 825, lines: [{ ...LINE, unitPriceMinor: 100000, taxable: true }] },
    opts()
  );
}

const taxLedger = (invoiceId: string) =>
  env.tdb.admin`select t.kind, e.side, e.amount_minor::int as amount from ledger_entries e
    join ledger_transactions t on t.id = e.transaction_id
    where e.account = 'tax_collected' and t.tenant_id = ${IDS.tenantA}
      and (t.source_id = ${invoiceId}::uuid or t.source_id in (select id from refunds where invoice_id = ${invoiceId}))
    order by t.occurred_at, t.id, e.side`;

beforeAll(async () => {
  env = await setupMoney({ taxAcknowledged: false });
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-3-10 tax settings', () => {
  it('SPEC-3-10-A2 no default rate exists, and tax cannot go out until the owner accepts the note', async () => {
    const s = await getTaxSettings(ctx.staffA(), opts());
    expect(s).toMatchObject({ defaultRateBps: null, taxLabel: null, acknowledged: false });
    expect(s.disclaimer).toContain('does not decide what is taxable');

    // Drafting with tax is fine; issuing it is not.
    const inv = await taxedInvoice();
    expect(inv.invoice.taxMinor).toBe(8250);
    await expect(
      issueInvoice(owner, inv.invoice.id, { ...opts(), now: NOON, paymentsEnabled: true })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    // An invoice without tax is not held up.
    const plain = await createInvoice(
      owner,
      { contactId: await newCustomer(env), lines: [LINE] },
      opts()
    );
    await expect(
      issueInvoice(owner, plain.invoice.id, { ...opts(), now: NOON, paymentsEnabled: true })
    ).resolves.toBeTruthy();
    // A quote with tax cannot be sent either.
    const q = await createQuote(
      owner,
      {
        title: 'Deck',
        contactId: await newCustomer(env, { consent: 'email' }),
        taxRateBps: 825,
        validUntil: '2026-12-31',
        termsText: 'Net 30.',
        lines: [{ ...LINE, taxable: true }]
      },
      opts()
    );
    await expect(
      sendQuote(
        owner,
        q.quote.id,
        { channel: 'email' },
        { ...opts(), now: NOON, gate: GATE_OPEN, flagEnabled: true }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // Saving without accepting the note is refused; staff cannot save at all.
    await expect(updateTaxSettings(owner, { taxLabel: 'Sales tax' }, opts())).rejects.toMatchObject(
      {
        code: 'VALIDATION_FAILED'
      }
    );
    await expect(
      updateTaxSettings(ctx.staffA(), { taxLabel: 'Sales tax', acknowledge: true }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const saved = await updateTaxSettings(
      owner,
      { taxLabel: 'Sales tax', acknowledge: true },
      opts()
    );
    expect(saved).toMatchObject({
      acknowledged: true,
      taxLabel: 'Sales tax',
      defaultRateBps: null
    });
    expect(saved.acknowledgedAt).not.toBeNull();
    // Later saves need no new acknowledgement.
    await expect(updateTaxSettings(owner, { defaultRateBps: 725 }, opts())).resolves.toMatchObject({
      defaultRateBps: 725
    });
    await expect(
      issueInvoice(owner, inv.invoice.id, { ...opts(), now: NOON, paymentsEnabled: true })
    ).resolves.toBeTruthy();
  });

  it('SPEC-3-10-A3 invoice tax posts to tax_collected and refunds give it back pro rata', async () => {
    const inv = await taxedInvoice(); // 100000 + 8250 tax
    const id = inv.invoice.id;
    await issueInvoice(owner, id, { ...opts(), now: NOON, paymentsEnabled: true });
    expect(await taxLedger(id)).toEqual([{ kind: 'invoice', side: 'credit', amount: 8250 }]);
    await recordManualPayment(
      owner,
      id,
      { amountMinor: 108250, method: 'check', idempotencyKey: 'tax-pay-000001' },
      opts()
    );
    const pay = (await getInvoice(owner, id, opts())).payments[0]!;
    const refund = (amountMinor: number, k: string) =>
      requestRefund(
        owner,
        id,
        {
          paymentId: pay.id,
          amountMinor,
          confirmAmountMinor: amountMinor,
          reason: 'Job canceled',
          idempotencyKey: k
        },
        { ...opts(), refundsEnabled: true, now: NOON }
      );
    await refund(54125, 'tax-refund-000001'); // half
    await refund(54125, 'tax-refund-000002'); // the rest
    const rows = await taxLedger(id);
    const back = rows.filter((r) => r.side === 'debit').map((r) => r.amount);
    expect(back).toEqual([4125, 4125]);
    const net = rows.reduce((s, r) => s + (r.side === 'credit' ? r.amount : -r.amount), 0);
    expect(net).toBe(0);
  });

  it('SPEC-3-10-A4 another tenant cannot read or change these settings', async () => {
    await env.tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
      values (${IDS.tenantB}, 'invoices', true) on conflict (tenant_id, module_key) do update set enabled = true`;
    const b = await getTaxSettings(ctx.ownerB(), opts());
    expect(b).toMatchObject({ taxLabel: null, acknowledged: false });
    await updateTaxSettings(ctx.ownerB(), { taxLabel: 'GST', acknowledge: true }, opts());
    expect((await getTaxSettings(owner, opts())).taxLabel).toBe('Sales tax');
    const rows = await env.tdb
      .admin`select tenant_id, tax_label from tenant_tax_settings order by tax_label`;
    expect(rows.map((r) => [r.tenant_id, r.tax_label])).toEqual([
      [IDS.tenantB, 'GST'],
      [IDS.tenantA, 'Sales tax']
    ]);
  });

  it('SPEC-3-10-A6 a default rate above 3000 basis points or below zero is refused', async () => {
    for (const defaultRateBps of [3001, -1, 12.5])
      await expect(updateTaxSettings(owner, { defaultRateBps }, opts())).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
    await expect(updateTaxSettings(owner, { defaultRateBps: 3000 }, opts())).resolves.toMatchObject(
      { defaultRateBps: 3000 }
    );
    // The database refuses it too.
    await expect(
      env.tdb
        .admin`update tenant_tax_settings set default_rate_bps = 3001 where tenant_id = ${IDS.tenantA}`
    ).rejects.toThrow();
  });
});
