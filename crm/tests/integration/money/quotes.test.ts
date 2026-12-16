import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { stopJobs } from '@/server/jobs';
import {
  acceptPublicQuote,
  createQuote,
  declinePublicQuote,
  expireQuotes,
  getPublicQuote,
  getQuote,
  reissueQuote,
  resolveQuoteToken,
  sendQuote,
  updateQuote,
  voidQuote
} from '@/server/quotes';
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

let env: MoneyEnv;
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
const deps = (over: object = {}) => ({
  db: undefined as never,
  now: NOON,
  gate: GATE_OPEN,
  smsProvider: sms,
  emailProvider: email,
  flagEnabled: true,
  ...over
});

beforeAll(async () => {
  env = await setupMoney();
});
afterAll(async () => {
  await stopJobs();
  await env?.tdb.drop();
});

/** A draft with a customer who consented to email, ready to send. */
async function draft(
  over: Record<string, unknown> = {},
  consent: 'sms' | 'email' | null = 'email'
) {
  const contactId = await newCustomer(env, { consent });
  const q = await createQuote(
    ctx.ownerA(),
    {
      title: 'Roof',
      contactId,
      taxRateBps: 825,
      validUntil: '2026-12-31',
      termsText: 'Net 30. Work warranted for one year.',
      lines: [{ ...LINE, taxable: true }],
      ...over
    },
    { db: env.appDb }
  );
  return { q, contactId };
}

/** Sends the quote and returns the plain token from the URL. */
async function sentQuote(over: Record<string, unknown> = {}) {
  const { q } = await draft(over);
  const r = await sendQuote(
    ctx.ownerA(),
    q.quote.id,
    { channel: 'email' },
    deps({ db: env.appDb })
  );
  if (r.status !== 'sent') throw new Error(`send failed: ${JSON.stringify(r)}`);
  return { id: q.quote.id, token: r.url.split('/q/')[1]! };
}

describe('SPEC-3-04 quotes', () => {
  it('numbers quotes per tenant without gaps and stores integer totals', async () => {
    const a = (await draft()).q.quote;
    const b = (await draft()).q.quote;
    expect(a.number).toMatch(/^Q-\d{4}$/);
    expect(Number(b.number.slice(2))).toBe(Number(a.number.slice(2)) + 1);
    expect(a.totalMinor).toBe(500000 + Math.round((500000 * 825) / 10000));
  });

  it('SPEC-3-04-A2: a public token opens only its own quote and returns no internal fields', async () => {
    const one = await sentQuote({ title: 'Quote one' });
    const two = await sentQuote({ title: 'Quote two' });
    const view = await getPublicQuote(one.token, { db: env.appDb });
    expect(view?.title).toBe('Quote one');
    expect((await getPublicQuote(two.token, { db: env.appDb }))?.title).toBe('Quote two');
    expect(Object.keys(view!).sort()).toEqual(
      [
        'acceptedAt',
        'business',
        'currency',
        'customerFirstName',
        'lines',
        'number',
        'state',
        'subtotalMinor',
        'taxLabel',
        'taxMinor',
        'termsText',
        'title',
        'totalMinor',
        'validUntil'
      ].sort()
    );
    expect(JSON.stringify(view)).not.toMatch(
      /tenantId|tenant_id|createdBy|created_by|tokenHash|token_hash/i
    );
    // A made-up or empty token resolves to nothing.
    expect(await getPublicQuote('not-a-real-token', { db: env.appDb })).toBeNull();
    expect(await resolveQuoteToken('', { db: env.appDb })).toBeNull();
    // Viewing moved the quote to viewed, once.
    const q = await getQuote(ctx.ownerA(), one.id, { db: env.appDb });
    expect(q.quote.status).toBe('viewed');
  });

  it('SPEC-3-04-A3: accept stores name, ip, terms hash and total; a second accept returns the first', async () => {
    const { id, token } = await sentQuote();
    const first = await acceptPublicQuote(
      token,
      { name: 'Pat Customer', email: 'pat@example.test', agree: true },
      { db: env.appDb, ip: '203.0.113.9', userAgent: 'TestBrowser/1', now: NOON }
    );
    expect(first.status).toBe('accepted');
    const again = await acceptPublicQuote(
      token,
      { name: 'Someone Else', agree: true },
      { db: env.appDb, ip: '198.51.100.1', now: NOON }
    );
    expect(again.status).toBe('already_accepted');
    const rows = await env.tdb.admin`select * from quote_acceptances where quote_id = ${id}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      accepted_name: 'Pat Customer',
      accepted_email: 'pat@example.test',
      user_agent: 'TestBrowser/1'
    });
    expect(rows[0]!.ip).toBe('203.0.113.9');
    expect(rows[0]!.terms_hash).toMatch(/^[0-9a-f]{64}$/);
    const q = await getQuote(ctx.ownerA(), id, { db: env.appDb });
    expect(Number(rows[0]!.total_minor_at_accept)).toBe(q.quote.totalMinor);
    expect(q.quote.status).toBe('accepted');
    await expect(
      acceptPublicQuote(token, { name: 'x', agree: false as unknown as true }, { db: env.appDb })
    ).rejects.toThrow();
  });

  it('SPEC-3-04-A4: acceptance rows cannot be updated or deleted by any role', async () => {
    const { id, token } = await sentQuote();
    await acceptPublicQuote(token, { name: 'Pat', agree: true }, { db: env.appDb, now: NOON });
    for (const role of ['app', 'worker'] as const) {
      await expect(
        env.tdb[role].begin(async (tx) => {
          await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
          await tx`update quote_acceptances set accepted_name = 'forged' where quote_id = ${id}`;
        })
      ).rejects.toThrow();
      await expect(
        env.tdb[role].begin(async (tx) => {
          await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true), set_config('app.role', 'owner', true)`;
          await tx`delete from quote_acceptances where quote_id = ${id}`;
        })
      ).rejects.toThrow();
    }
    // The owner role and the superuser are stopped by the trigger.
    await expect(
      env.tdb.admin`update quote_acceptances set accepted_name = 'forged' where quote_id = ${id}`
    ).rejects.toThrow(/append-only/);
    await expect(
      env.tdb.admin`delete from quote_acceptances where quote_id = ${id}`
    ).rejects.toThrow(/append-only/);
  });

  it('SPEC-3-04-A6: send is refused without consent or in quiet hours, and nothing is sent', async () => {
    sms.sent.length = 0;
    email.sent.length = 0;
    const noConsent = await draft({}, null);
    const r1 = await sendQuote(
      ctx.ownerA(),
      noConsent.q.quote.id,
      { channel: 'sms' },
      deps({ db: env.appDb })
    );
    expect(r1.status).toBe('blocked');
    const quiet = await draft({}, 'sms');
    const r2 = await sendQuote(
      ctx.ownerA(),
      quiet.q.quote.id,
      { channel: 'sms' },
      deps({ db: env.appDb, now: NIGHT })
    );
    expect(r2).toMatchObject({ status: 'blocked' });
    const off = await sendQuote(
      ctx.ownerA(),
      quiet.q.quote.id,
      { channel: 'sms' },
      deps({ db: env.appDb, gate: { outboundEnabled: false } })
    );
    expect(off).toMatchObject({ status: 'blocked', reason: 'outbound_disabled' });
    const flagOff = await sendQuote(
      ctx.ownerA(),
      quiet.q.quote.id,
      { channel: 'sms' },
      deps({ db: env.appDb, flagEnabled: false })
    );
    expect(flagOff).toMatchObject({ status: 'blocked', reason: 'flag_off' });
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    // The quotes stay drafts and their links were revoked.
    for (const id of [noConsent.q.quote.id, quiet.q.quote.id]) {
      expect((await getQuote(ctx.ownerA(), id, { db: env.appDb })).quote.status).toBe('draft');
      const live = await env.tdb
        .admin`select count(*)::int as n from quote_links where quote_id = ${id} and revoked_at is null`;
      expect(live[0]!.n).toBe(0);
    }
  });

  it('refuses a send from the system role or without a user (a service token cannot send)', async () => {
    const { q } = await draft();
    await expect(
      sendQuote(
        { tenantId: IDS.tenantA, role: 'system' },
        q.quote.id,
        { channel: 'email' },
        deps({ db: env.appDb })
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('SPEC-3-04-A7: editing after send is refused; void and reissue works', async () => {
    const { id } = await sentQuote({ title: 'Original' });
    await expect(
      updateQuote(ctx.ownerA(), id, { title: 'Changed' }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    // The database refuses too, whatever the service does.
    await expect(
      env.tdb
        .admin`update quotes set total_minor = 1, subtotal_minor = 1, tax_minor = 0 where id = ${id}`
    ).rejects.toThrow(/cannot be edited/);
    await expect(env.tdb.admin`delete from quote_lines where quote_id = ${id}`).rejects.toThrow(
      /cannot be edited/
    );
    const reissued = await reissueQuote(ctx.ownerA(), id, { db: env.appDb });
    expect(reissued.quote.status).toBe('draft');
    expect(reissued.quote.revision).toBe(2);
    expect(reissued.quote.parentQuoteId).toBe(id);
    expect(reissued.lines).toHaveLength(1);
    expect((await getQuote(ctx.ownerA(), id, { db: env.appDb })).quote.status).toBe('void');
    // A voided quote answers "no longer available" and cannot be accepted.
    const { token } = await sentQuote();
    const v = await env.tdb
      .admin`select quote_id from quote_links order by created_at desc limit 1`;
    await voidQuote(ctx.ownerA(), v[0]!.quote_id, { db: env.appDb });
    expect(
      await acceptPublicQuote(token, { name: 'Pat', agree: true }, { db: env.appDb, now: NOON })
    ).toEqual({ status: 'void' });
  });

  it('SPEC-3-04-A9: the expiry job marks expired and a public accept is refused', async () => {
    const { id, token } = await sentQuote({ validUntil: '2026-11-01' });
    // Still inside its date on 1 November.
    expect(await expireQuotes(IDS.tenantA, '2026-11-01', { db: env.appDb })).toBe(0);
    expect(await expireQuotes(IDS.tenantA, '2026-11-02', { db: env.appDb })).toBeGreaterThanOrEqual(
      1
    );
    expect((await getQuote(ctx.ownerA(), id, { db: env.appDb })).quote.status).toBe('expired');
    expect(
      await acceptPublicQuote(
        token,
        { name: 'Pat', agree: true },
        { db: env.appDb, now: new Date('2026-11-03T00:00:00Z') }
      )
    ).toEqual({ status: 'expired' });
    expect(
      (await getPublicQuote(token, { db: env.appDb, now: new Date('2026-11-03T00:00:00Z') }))?.state
    ).toBe('expired');
  });

  it('a decline is recorded once and blocks a later accept', async () => {
    const { id, token } = await sentQuote();
    expect(await declinePublicQuote(token, { reason: 'Too high' }, { db: env.appDb })).toEqual({
      status: 'declined'
    });
    expect(await declinePublicQuote(token, {}, { db: env.appDb })).toEqual({ status: 'not_open' });
    expect(
      await acceptPublicQuote(token, { name: 'Pat', agree: true }, { db: env.appDb, now: NOON })
    ).toEqual({ status: 'declined' });
    expect((await getQuote(ctx.ownerA(), id, { db: env.appDb })).quote.status).toBe('declined');
  });

  it('is off when the module is off', async () => {
    await env.tdb
      .admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'quotes'`;
    await expect(
      createQuote(ctx.ownerA(), { title: 'x', lines: [] }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
    await env.tdb
      .admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'quotes'`;
  });
});
