import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { createInvoice, issueInvoice, sendFirstReminder, sendInvoice } from '@/server/invoices';
import { stopJobs } from '@/server/jobs';
import { acceptPublicQuote, createQuote, sendQuote } from '@/server/quotes';
import { ctx, IDS } from '../helpers/fixtures';
import { GATE_OPEN, LINE, newCustomer, NOON, setupMoney, type MoneyEnv } from '../helpers/money';

let env: MoneyEnv;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

async function setConfig(moduleKey: 'quotes' | 'invoices', json: string) {
  await env.tdb.admin`update tenant_modules set config = ${json}::jsonb
    where module_key = ${moduleKey} and tenant_id = ${IDS.tenantA}`;
}

async function acceptNewQuote() {
  const contactId = await newCustomer(env, { consent: 'email' });
  const q = await createQuote(
    ctx.ownerA(),
    { title: 'Deck', contactId, validUntil: '2026-12-31', lines: [LINE] },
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
      flagEnabled: true
    }
  );
  const token = (sent as { url: string }).url.split('/q/')[1]!;
  await acceptPublicQuote(token, { name: 'Pat', agree: true }, { db: env.appDb, now: NOON });
  return q.quote.id;
}

describe('SPEC-3-04 billing defaults: accepted quote makes a draft invoice', () => {
  it('SPEC-3-04-A11: with no setting, an accepted quote auto-creates one DRAFT invoice and sends nothing', async () => {
    await setConfig('quotes', '{}');
    const before = email.sent.length;
    const quoteId = await acceptNewQuote();
    const rows = await env.tdb
      .admin`select status, total_minor from invoices where quote_id = ${quoteId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe('draft');
    expect(email.sent.length - before).toBe(1); // only the quote itself; the invoice was not sent
  });

  it('SPEC-3-04-A12: a tenant that sets auto_convert to false gets no invoice on accept', async () => {
    await setConfig('quotes', '{"auto_convert": false}');
    const quoteId = await acceptNewQuote();
    const rows = await env.tdb.admin`select id from invoices where quote_id = ${quoteId}`;
    expect(rows).toHaveLength(0);
  });
});

describe('SPEC-3-05 billing defaults: first payment reminder is on', () => {
  async function overdueInvoice() {
    const contactId = await newCustomer(env, { consent: 'email' });
    const draft = await createInvoice(
      ctx.ownerA(),
      { contactId, dueOn: '2026-10-20', lines: [LINE] },
      { db: env.appDb }
    );
    await issueInvoice(ctx.ownerA(), draft.invoice.id, {
      db: env.appDb,
      now: NOON
    });
    await sendInvoice(
      ctx.ownerA(),
      draft.invoice.id,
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
    return draft.invoice.id;
  }
  const deps = () => ({
    db: env.appDb,
    now: NOON,
    gate: GATE_OPEN,
    emailProvider: email,
    smsProvider: sms
  });

  it('SPEC-3-05-A12: with no setting, one reminder goes out the day after the due date, through the gate', async () => {
    await setConfig('invoices', '{}');
    const id = await overdueInvoice();
    const before = email.sent.length;
    expect(
      await sendFirstReminder(IDS.tenantA, id, {
        ...deps(),
        flagEnabled: true
      })
    ).toBe('sent');
    expect(email.sent.length - before).toBe(1);
    // a second sweep never sends a second reminder
    expect(
      await sendFirstReminder(IDS.tenantA, id, {
        ...deps(),
        flagEnabled: true
      })
    ).toBe('skipped');
  });

  it('SPEC-3-05-A13: INVOICES_SEND_ENABLED off sends nothing even though the reminder is on', async () => {
    await setConfig('invoices', '{}');
    const id = await overdueInvoice();
    const before = email.sent.length;
    expect(
      await sendFirstReminder(IDS.tenantA, id, {
        ...deps(),
        flagEnabled: false
      })
    ).toBe('flag_off');
    expect(email.sent.length).toBe(before);
  });

  it('SPEC-3-05-A14: a tenant that sets first_reminder to false gets no reminder', async () => {
    await setConfig('invoices', '{"first_reminder": false}');
    const id = await overdueInvoice();
    const before = email.sent.length;
    expect(
      await sendFirstReminder(IDS.tenantA, id, {
        ...deps(),
        flagEnabled: true
      })
    ).toBe('skipped');
    expect(email.sent.length).toBe(before);
  });
});
