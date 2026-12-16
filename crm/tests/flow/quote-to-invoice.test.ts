import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { convertQuote, getInvoice } from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import {
  acceptPublicQuote,
  createQuote,
  getPublicQuote,
  getQuote,
  sendQuote
} from '@/server/quotes';
import { ctx } from '../helpers/fixtures';
import { GATE_OPEN, LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../helpers/money';

let env: MoneyEnv;
// One provider per file: the fake numbers its message ids, and each id may be used once.
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-3-04 flow: quote to invoice', () => {
  it('SPEC-3-04-A5: draft, send (stub), view, accept, convert creates an invoice with the same total', async () => {
    const contactId = await newCustomer(env, { consent: 'email' });
    const q = await createQuote(
      ctx.ownerA(),
      {
        title: 'Kitchen remodel',
        contactId,
        taxRateBps: 725,
        taxLabel: 'Sales tax',
        validUntil: '2026-12-31',
        termsText: 'Half down. Balance on completion.',
        lines: [
          { description: 'Cabinets', quantity: 14.5, unitPriceMinor: 31999, taxable: true },
          { description: 'Install labor', quantity: 1, unitPriceMinor: 480000 },
          { description: 'Upgrade: soft-close', quantity: 1, unitPriceMinor: 60000, optional: true }
        ]
      },
      { db: env.appDb }
    );
    const sent = await sendQuote(
      ctx.ownerA(),
      q.quote.id,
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
    expect(sms.sent).toHaveLength(0);
    const token = (sent as { url: string }).url.split('/q/')[1]!;
    expect((await getPublicQuote(token, { db: env.appDb, now: NOON }))?.state).toBe('open');
    expect(
      await acceptPublicQuote(
        token,
        { name: 'Pat Homeowner', agree: true },
        { db: env.appDb, now: NOON }
      )
    ).toMatchObject({ status: 'accepted' });
    // Accepting does not make an invoice on its own (auto-convert is off by default).
    expect(
      (
        await env.tdb.admin`select count(*)::int as n from invoices where quote_id = ${q.quote.id}`
      )[0]!.n
    ).toBe(0);
    const converted = await convertQuote(ctx.ownerA(), q.quote.id, { db: env.appDb });
    const quote = (await getQuote(ctx.ownerA(), q.quote.id, { db: env.appDb })).quote;
    expect(converted.invoice.totalMinor).toBe(quote.totalMinor);
    expect(converted.invoice.subtotalMinor).toBe(quote.subtotalMinor);
    expect(converted.invoice.taxMinor).toBe(quote.taxMinor);
    expect(converted.invoice.status).toBe('draft');
    expect(converted.lines).toHaveLength(2); // the optional line is not billed
    // A second click returns the same draft.
    const again = await convertQuote(ctx.ownerA(), q.quote.id, { db: env.appDb });
    expect(again.invoice.id).toBe(converted.invoice.id);
    expect(
      (await getInvoice(ctx.ownerA(), converted.invoice.id, { db: env.appDb })).invoice.quoteId
    ).toBe(q.quote.id);
  });

  it('only an accepted quote converts, and auto-convert (off by default) makes a draft on accept', async () => {
    const contactId = await newCustomer(env, { consent: 'email' });
    const q = await createQuote(
      ctx.ownerA(),
      { title: 'Fence', contactId, lines: [LINE] },
      { db: env.appDb }
    );
    await expect(convertQuote(ctx.ownerA(), q.quote.id, { db: env.appDb })).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await env.tdb
      .admin`update tenant_modules set config = '{"auto_convert": true}'::jsonb where module_key = 'quotes' and tenant_id = ${ctx.ownerA().tenantId}`;
    const sent = await sendQuote(
      ctx.ownerA(),
      q.quote.id,
      { channel: 'email' },
      { db: env.appDb, now: NOON, gate: GATE_OPEN, emailProvider: email, flagEnabled: true }
    );
    const token = (sent as { url: string }).url.split('/q/')[1]!;
    await acceptPublicQuote(token, { name: 'Pat', agree: true }, { db: env.appDb, now: NOON });
    const drafts = await env.tdb
      .admin`select status, total_minor from invoices where quote_id = ${q.quote.id}`;
    expect(drafts).toHaveLength(1);
    expect(drafts[0]!.status).toBe('draft'); // never issued or sent on its own
    expect(email.sent).toHaveLength(2); // the first test's quote and this one; no invoice was sent
  });
});
