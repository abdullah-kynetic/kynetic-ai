import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeSmsAccountProvider, FakeSmsProvider } from '@/server/adapters/sms/fake';
import { canContact, recordConsent, revokeConsent } from '@/server/consent';
import { mergeContacts } from '@/server/contacts';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import {
  a2pClientView,
  applyA2pStatus,
  clientFacingA2pText,
  handleTwilioInbound,
  applyPrice,
  buyTenantNumber,
  closeTenantSms,
  createTwilioProcessor,
  maybeWarnCap80,
  NumberUnavailableError,
  provisionTenantSms,
  reconcileAllTenants,
  reconcileStuckSent,
  releaseTenantNumber,
  sendSms,
  smsCapDecision,
  submitA2pRegistration,
  SubaccountsDisabledError,
  suspendTenantSms
} from '@/server/messaging';
import { twilioSignature } from '@/server/adapters/sms/twilio';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

const NOON = new Date('2026-10-26T19:00:00Z');
const gate = { outboundEnabled: true };
const sysA = { tenantId: IDS.tenantA, role: 'system' as const };
const sysB = { tenantId: IDS.tenantB, role: 'system' as const };
const BASE = 'https://portal.example.test';

let tdb: TestDatabase;
let appDb: Db;
let workerDb: Db;
let n = 0;
const accounts = new FakeSmsAccountProvider();
const sms = new FakeSmsProvider();
const deps = (provider = accounts) => ({ provider, db: workerDb, enabled: true });

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  appDb = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: BASE,
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32)
  });
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'alex_core', true) on conflict do nothing`;
  // The seed ships numbers and call costs; these tests start from a clean slate.
  await tdb.admin`delete from phone_numbers`;
  await tdb.admin`delete from a2p_registrations`;
  await tdb.admin`delete from tenant_sms_accounts`;
  await tdb.admin`delete from tenant_messaging_settings`;
  await tdb.admin`update calls set cost_cents = 0`;
  await tdb.admin`delete from messages where channel = 'sms' and direction = 'outbound'`;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

async function newLead(consent = true, tenant: string = IDS.tenantA) {
  n += 1;
  const phone = `+1555556${String(1000 + n)}`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone)
    values (${tenant}, ${'Lead ' + n}, ${phone}, 'America/Los_Angeles') returning id`;
  if (consent) {
    for (const channel of ['sms', 'phone_call'] as const) {
      await recordConsent(
        tenant === IDS.tenantA ? ctx.ownerA() : ctx.ownerB(),
        {
          contactId: c.id,
          channel,
          source: 'form',
          capturedText: 'ok',
          capturedAt: new Date('2026-10-01')
        },
        { db: appDb }
      );
    }
  }
  return { id: c.id as string, phone };
}
const event = (payload: unknown, externalId = `e${++n}`) => ({
  id: crypto.randomUUID(),
  source: 'twilio',
  externalId,
  tenantId: null,
  payload
});
const run = (e: Parameters<ReturnType<typeof createTwilioProcessor>>[0]) =>
  createTwilioProcessor({ provider: sms, db: workerDb, gate })(e);

describe('SPEC-1-01 subaccount per tenant', () => {
  it('SPEC-1-01-A1 provisioning twice makes one subaccount and two secrets', async () => {
    await expect(provisionTenantSms(sysA, { ...deps(), enabled: false })).rejects.toBeInstanceOf(
      SubaccountsDisabledError
    );
    const first = await provisionTenantSms(sysA, deps());
    const second = await provisionTenantSms(sysA, deps());
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.accountSid).toBe(first.accountSid);
    expect(accounts.accounts.size).toBe(1);
    const rows =
      await tdb.admin`select count(*)::int as n from tenant_sms_accounts where tenant_id = ${IDS.tenantA}`;
    expect(rows[0].n).toBe(1);
    const secrets =
      await tdb.admin`select name from tenant_secrets where tenant_id = ${IDS.tenantA} and provider = 'twilio' order by name`;
    expect(secrets.map((s) => s.name)).toEqual(
      expect.arrayContaining(['account_sid', 'auth_token'])
    );
  });

  it('SPEC-1-01-A2 the token is in no table except sealed tenant_secrets', async () => {
    const token = [...accounts.accounts.values()][0].authToken;
    for (const t of [
      'tenant_sms_accounts',
      'audit_log',
      'activities',
      'webhook_events',
      'messages'
    ]) {
      const hit = await tdb.admin.unsafe(
        `select 1 from ${t} x where x::text like '%' || $1 || '%' limit 1`,
        [token]
      );
      expect(hit, t).toHaveLength(0);
    }
    const jobs = await tdb.admin.unsafe(
      `select 1 from pgboss.job j where j.data::text like '%' || $1 || '%' limit 1`,
      [token]
    );
    expect(jobs).toHaveLength(0);
  });

  it('SPEC-1-01-A3 tenant isolation, and the web role reads no secrets or sid', async () => {
    await provisionTenantSms(sysB, deps());
    // The web role has no access at all (the table holds the sid); the worker sees its own tenant only.
    await expect(
      tdb.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true)`;
        return tx`select tenant_id from tenant_sms_accounts`;
      })
    ).rejects.toThrow(/permission denied/);
    const viaWorker = await tdb.worker.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantA}, true)`;
      return tx`select tenant_id from tenant_sms_accounts`;
    });
    expect(viaWorker.map((r) => r.tenant_id)).toEqual([IDS.tenantA]);
    await expect(tdb.app`select * from tenant_secrets`).rejects.toThrow(/permission denied/);
  });

  it('SPEC-1-01-A4 a crash after the provider create re-attaches, one account only', async () => {
    const [{ slug }] = await tdb.admin`select slug from tenants where id = ${IDS.tenantA}`;
    const p = new FakeSmsAccountProvider();
    await p.createSubaccount({ friendlyName: `kynetic-${slug}` }); // created, then our store "crashed"
    await tdb.admin`delete from tenant_sms_accounts where tenant_id = ${IDS.tenantA}`;
    await tdb.admin`delete from tenant_secrets where tenant_id = ${IDS.tenantA}`;
    const r = await provisionTenantSms(sysA, deps(p));
    expect(r.created).toBe(false);
    expect(p.accounts.size).toBe(1);
    const [row] =
      await tdb.admin`select status, account_sid from tenant_sms_accounts where tenant_id = ${IDS.tenantA}`;
    expect(row).toMatchObject({ status: 'active', account_sid: r.accountSid });
  });

  it('SPEC-1-01-A5 suspend and close change status, and a suspended tenant still cannot send', async () => {
    await suspendTenantSms(sysA, deps());
    const [s] =
      await tdb.admin`select status from tenant_sms_accounts where tenant_id = ${IDS.tenantA}`;
    expect(s.status).toBe('suspended');
    await tdb.admin`update tenants set status = 'suspended' where id = ${IDS.tenantA}`;
    const lead = await newLead();
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `s${n}` },
      { provider: sms, now: NOON, gate }
    );
    expect(r).toMatchObject({ status: 'blocked', reason: 'tenant_suspended' });
    await tdb.admin`update tenants set status = 'active' where id = ${IDS.tenantA}`;
    await closeTenantSms(sysB, deps());
    const [c] =
      await tdb.admin`select status, closed_at from tenant_sms_accounts where tenant_id = ${IDS.tenantB}`;
    expect(c.status).toBe('closed');
    expect(c.closed_at).not.toBeNull();
    await provisionTenantSms(sysA, deps()).catch(() => undefined);
    await tdb.admin`update tenant_sms_accounts set status = 'active' where tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  });
});

describe('SPEC-1-02 number purchase', () => {
  it('SPEC-1-02-A1 buying twice gives one row and one purchase', async () => {
    const a = await buyTenantNumber(sysA, { areaCode: '415' }, { ...deps(), publicBaseUrl: BASE });
    const b = await buyTenantNumber(sysA, { areaCode: '415' }, { ...deps(), publicBaseUrl: BASE });
    expect(a.status).toBe('bought');
    expect(b.status).toBe('existing');
    expect(accounts.bought.filter((x) => x.e164 === (a as { e164: string }).e164)).toHaveLength(1);
    const rows =
      await tdb.admin`select a2p_status from phone_numbers where tenant_id = ${IDS.tenantA} and released_at is null`;
    expect(rows).toHaveLength(1);
    expect(rows[0].a2p_status).toBe('not_registered');
  });

  it('SPEC-1-02-A2 an inbound to the bought number lands in the owning tenant only', async () => {
    const [{ e164 }] =
      await tdb.admin`select e164 from phone_numbers where tenant_id = ${IDS.tenantA}`;
    const sender = '+15555559001';
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone) values (${IDS.tenantB}, 'Same phone', ${sender}, 'UTC')`;
    await run(
      event({
        kind: 'inbound',
        event: {
          providerId: 'SM-A2',
          fromE164: sender,
          toE164: e164,
          body: 'hello',
          isStop: false,
          isHelp: false
        }
      })
    );
    const rows =
      await tdb.admin`select tenant_id, contact_id from messages where provider_message_id = 'SM-A2'`;
    expect(rows).toHaveLength(1);
    expect(rows[0].tenant_id).toBe(IDS.tenantA);
    expect(rows[0].contact_id).toBeNull();
  });

  it('SPEC-1-02-A3 a number owned by another tenant is refused without naming it', async () => {
    const taken = await accounts.searchLocalNumbers({ areaCode: '650', limit: 5 });
    for (const c of taken) {
      await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${IDS.tenantA}, ${c.e164}, 'twilio', ${'PNx' + c.e164}, 'voice')`;
    }
    await provisionTenantSms(sysB, deps());
    await tdb.admin`update tenant_sms_accounts set status = 'active' where tenant_id = ${IDS.tenantB}`;
    const err = await buyTenantNumber(
      sysB,
      { areaCode: '650' },
      { ...deps(), publicBaseUrl: BASE }
    ).catch((e) => e);
    expect(err).toBeInstanceOf(NumberUnavailableError);
    expect(String(err.message)).not.toContain(IDS.tenantA);
    await expect(
      tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${IDS.tenantB}, ${taken[0].e164}, 'twilio', 'PNdup', 'voice')`
    ).rejects.toThrow(/phone_numbers_e164_key/);
  });

  it('SPEC-1-02-A4 a released number stops routing and cannot send', async () => {
    const [num] =
      await tdb.admin`select id, e164 from phone_numbers where tenant_id = ${IDS.tenantA} and purpose = 'sms'`;
    await tdb.admin`update phone_numbers set a2p_status = 'approved' where id = ${num.id}`;
    await releaseTenantNumber(sysA, num.id, deps());
    expect(accounts.released.length).toBe(1);
    await run(
      event({
        kind: 'inbound',
        event: {
          providerId: 'SM-REL',
          fromE164: '+15555559002',
          toE164: num.e164,
          body: 'x',
          isStop: false,
          isHelp: false
        }
      })
    );
    expect(
      await tdb.admin`select 1 from messages where provider_message_id = 'SM-REL'`
    ).toHaveLength(0);
    const lead = await newLead();
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `r${n}` },
      { provider: sms, now: NOON, gate }
    );
    expect(r).toMatchObject({ status: 'blocked', reason: 'sms_not_approved' });
  });

  it('SPEC-1-02-A5 a purchase over the rent cap is refused with a stored reason', async () => {
    await tdb.admin`insert into tenant_messaging_settings (tenant_id, number_rent_cap_cents) values (${IDS.tenantA}, 100) on conflict (tenant_id) do update set number_rent_cap_cents = 100`;
    const r = await buyTenantNumber(sysA, { areaCode: '212' }, { ...deps(), publicBaseUrl: BASE });
    expect(r).toEqual({ status: 'refused', reason: 'number_rent_cap' });
    const [a] =
      await tdb.admin`select last_error from tenant_sms_accounts where tenant_id = ${IDS.tenantA}`;
    expect(a.last_error).toContain('number_rent_cap');
    await tdb.admin`update tenant_messaging_settings set number_rent_cap_cents = null where tenant_id = ${IDS.tenantA}`;
  });
});

describe('SPEC-1-03 A2P registration', () => {
  const submission = {
    businessLegalName: 'Tenant A LLC',
    useCase: 'Customer care',
    sampleMessages: ['Tenant A: your visit is tomorrow at 10. Reply STOP to opt out.'],
    optInDescription: 'Web form checkbox',
    ein: '123456789'
  };
  async function sendOk() {
    const lead = await newLead();
    return sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `a${n}` },
      { provider: sms, now: NOON, gate }
    );
  }

  it('SPEC-1-03-A7 the full EIN is never stored outside tenant_secrets', async () => {
    await tdb.admin`update tenant_sms_accounts set status = 'active' where tenant_id = ${IDS.tenantA}`;
    await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose) values (${IDS.tenantA}, '+15555550111', 'twilio', 'PNa2p', 'sms')`;
    const r = await submitA2pRegistration(sysA, submission, deps());
    expect(r.status).toBe('submitted');
    const hit = await tdb.admin`select 1 from a2p_registrations x where x::text like '%123456789%'`;
    expect(hit).toHaveLength(0);
    const [row] =
      await tdb.admin`select ein_last4 from a2p_registrations where tenant_id = ${IDS.tenantA}`;
    expect(row.ein_last4).toBe('6789');
    const [num] =
      await tdb.admin`select a2p_status from phone_numbers where provider_sid = 'PNa2p'`;
    expect(num.a2p_status).toBe('submitted');
  });

  it('SPEC-1-03-A6 the client view never says "live" before approval', async () => {
    const view = await a2pClientView(ctx.ownerA(), appDb);
    expect(view.status).toBe('submitted');
    expect(view.text).not.toMatch(/\blive\b/i);
    // Tenant B has not started; it sees its own state, never A's.
    expect(await a2pClientView(ctx.ownerB(), appDb)).toMatchObject({ status: 'not_started' });
    for (const s of ['not_started', 'submitted', 'pending', 'rejected', 'suspended'] as const) {
      expect(clientFacingA2pText(s)).not.toMatch(/\blive\b/i);
    }
  });

  it('SPEC-1-03-A1 a rejected campaign stores its reason and blocks sending', async () => {
    expect(
      await applyA2pStatus(sysA, { status: 'rejected', rejectionCode: '30884' }, workerDb)
    ).toEqual({ changed: true });
    const [reg] =
      await tdb.admin`select status, rejection_reason from a2p_registrations where tenant_id = ${IDS.tenantA}`;
    expect(reg.status).toBe('rejected');
    expect(reg.rejection_reason).toContain('sample messages');
    expect(await sendOk()).toMatchObject({ status: 'blocked', reason: 'sms_not_approved' });
  });

  it('SPEC-1-03-A2 an approved registration lets a send pass the gate in stub mode', async () => {
    await submitA2pRegistration(sysA, submission, deps());
    await applyA2pStatus(sysA, { status: 'approved' }, workerDb);
    expect(await sendOk()).toMatchObject({ status: 'sent' });
  });

  it('SPEC-1-03-A3 a duplicate status creates no second change', async () => {
    const before =
      await tdb.admin`select updated_at from a2p_registrations where tenant_id = ${IDS.tenantA} and status = 'approved'`;
    expect(await applyA2pStatus(sysA, { status: 'approved' }, workerDb)).toEqual({
      changed: false
    });
    const after =
      await tdb.admin`select updated_at from a2p_registrations where tenant_id = ${IDS.tenantA} and status = 'approved'`;
    expect(after[0].updated_at).toEqual(before[0].updated_at);
  });

  it('SPEC-1-03-A4 tenant B cannot read tenant A registrations', async () => {
    const rows = await tdb.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true)`;
      return tx`select id from a2p_registrations`;
    });
    expect(rows).toHaveLength(0);
  });
});

describe('SPEC-1-04 inbound SMS', () => {
  const inbound = (from: string, body: string, sid: string, extra: object = {}) => ({
    kind: 'inbound',
    event: {
      providerId: sid,
      fromE164: from,
      toE164: '+15555550111',
      body,
      isStop: false,
      isHelp: false,
      ...extra
    }
  });

  it('SPEC-1-04-A1 a duplicate inbound makes one message', async () => {
    const lead = await newLead();
    await run(event(inbound(lead.phone, 'hi', 'SM-D1'), 'ext-1'));
    await run(event(inbound(lead.phone, 'hi', 'SM-D1'), 'ext-2'));
    expect(
      await tdb.admin`select 1 from messages where provider_message_id = 'SM-D1'`
    ).toHaveLength(1);
    const [m] =
      await tdb.admin`select match_state, contact_id from messages where provider_message_id = 'SM-D1'`;
    expect(m).toMatchObject({ match_state: 'matched', contact_id: lead.id });
  });

  it('SPEC-1-04-A2 a sender who is a contact in two tenants lands only in the tenant owning the To number', async () => {
    const inA = await newLead(false, IDS.tenantA);
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone) values (${IDS.tenantB}, 'Same person in B', ${inA.phone}, 'UTC')`;
    await run(event(inbound(inA.phone, 'hello A', 'SM-TWO')));
    const rows =
      await tdb.admin`select tenant_id, contact_id, match_state from messages where provider_message_id = 'SM-TWO'`;
    expect(rows).toEqual([{ tenant_id: IDS.tenantA, contact_id: inA.id, match_state: 'matched' }]);
    const inB = await tdb.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true)`;
      return tx`select id from messages where provider_message_id = 'SM-TWO'`;
    });
    expect(inB).toHaveLength(0);
  });

  it('SPEC-1-04-A5 a post signed by the client subaccount is stored only after the worker checks its token', async () => {
    const lead = await newLead(false);
    const clientToken = 'client-token-synthetic-222222222';
    const form = new URLSearchParams({
      AccountSid: `AC${'2'.repeat(32)}`,
      MessageSid: 'SM-SUB1',
      From: lead.phone,
      To: '+15555550111',
      Body: 'from the subaccount'
    });
    const url = `${BASE}/api/hooks/twilio/inbound`;
    const post = (token: string, f = form) =>
      handleTwilioInbound(
        new Request(url, {
          method: 'POST',
          headers: { 'x-twilio-signature': twilioSignature(token, url, f) },
          body: f.toString()
        }),
        { provider: sms, subaccounts: { masterAccountSid: `AC${'0'.repeat(32)}` } }
      );
    // Without the subaccount option a bad master signature is refused as before.
    expect(
      (
        await handleTwilioInbound(new Request(url, { method: 'POST', body: form.toString() }), {
          provider: sms
        })
      ).status
    ).toBe(401);
    // The master token did not sign it, so the route holds it unverified.
    expect((await post(clientToken)).status).toBe(200);
    const [held] =
      await tdb.admin`select id, payload from webhook_events where source = 'twilio' and external_id = 'unverified:inbound:SM-SUB1'`;
    expect(held.payload.kind).toBe('unverified');
    const processor = (token: string) =>
      createTwilioProcessor({
        provider: sms,
        db: workerDb,
        gate,
        publicBaseUrl: BASE,
        clientToken: async (c) => (c.tenantId === IDS.tenantA ? token : null)
      });
    const row = {
      id: held.id,
      source: 'twilio',
      externalId: 'x',
      tenantId: null,
      payload: held.payload
    };
    // The wrong token drops it; the client's own token stores it in the tenant owning the number.
    await processor('wrong-token-synthetic-0000000000')(row);
    expect(
      await tdb.admin`select 1 from messages where provider_message_id = 'SM-SUB1'`
    ).toHaveLength(0);
    await processor(clientToken)(row);
    const [m] =
      await tdb.admin`select tenant_id, contact_id from messages where provider_message_id = 'SM-SUB1'`;
    expect(m).toEqual({ tenant_id: IDS.tenantA, contact_id: lead.id });
    // The master account's own posts are never held.
    const master = new URLSearchParams(form);
    master.set('AccountSid', `AC${'0'.repeat(32)}`);
    master.set('MessageSid', 'SM-SUB2');
    expect((await post(clientToken, master)).status).toBe(401);
  });

  it('SPEC-1-04-A3 an unknown sender is stored without creating a contact', async () => {
    const before = await tdb.admin`select count(*)::int as n from contacts`;
    await run(event(inbound('+15555558001', 'who is this', 'SM-U1')));
    const [m] =
      await tdb.admin`select match_state, contact_id from messages where provider_message_id = 'SM-U1'`;
    expect(m).toMatchObject({ match_state: 'unknown_sender', contact_id: null });
    expect((await tdb.admin`select count(*)::int as n from contacts`)[0].n).toBe(before[0].n);
  });

  it('SPEC-1-04-A4 a sender matching two contacts is ambiguous and linked to neither', async () => {
    const phone = '+15555558002';
    for (const nm of ['Twin 1', 'Twin 2']) {
      await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone) values (${IDS.tenantA}, ${nm}, ${phone}, 'UTC')`;
    }
    await run(event(inbound(phone, 'hello', 'SM-AMB')));
    const [m] =
      await tdb.admin`select match_state, contact_id from messages where provider_message_id = 'SM-AMB'`;
    expect(m).toMatchObject({ match_state: 'ambiguous', contact_id: null });
  });

  it('SPEC-1-04-A6 an inbound to a released number creates no message', async () => {
    await run(
      event({
        kind: 'inbound',
        event: {
          providerId: 'SM-GONE',
          fromE164: '+15555558003',
          toE164: '+15555550199',
          body: 'x',
          isStop: false,
          isHelp: false
        }
      })
    );
    expect(
      await tdb.admin`select 1 from messages where provider_message_id = 'SM-GONE'`
    ).toHaveLength(0);
  });

  it('SPEC-1-04 media fields are stored', async () => {
    await run(
      event(
        inbound('+15555558004', 'pic', 'SM-MMS', {
          numMedia: 1,
          mediaUrls: ['https://media.example.test/1']
        })
      )
    );
    const [m] =
      await tdb.admin`select num_media, media from messages where provider_message_id = 'SM-MMS'`;
    expect(m.num_media).toBe(1);
    expect(JSON.stringify(m.media)).toContain('media.example.test');
  });
});

describe('SPEC-1-05 delivery receipts', () => {
  async function sent() {
    const lead = await newLead();
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `m${++n}` },
      { provider: sms, now: NOON, gate }
    );
    if (r.status !== 'sent') throw new Error('setup ' + JSON.stringify(r));
    return { lead, sid: r.providerId, id: r.messageId };
  }
  const st = (sid: string, status: string, extra: object = {}) =>
    event({
      kind: 'status',
      event: { providerId: sid, status, fromE164: '+15555550111', ...extra }
    });

  it('SPEC-1-05-A1 and SPEC-1-05-A2 queued to sent to delivered, and a late sent never undoes it', async () => {
    const m = await sent();
    await run(st(m.sid, 'delivered'));
    await run(st(m.sid, 'sent'));
    const [row] = await tdb.admin`select status, delivered_at from messages where id = ${m.id}`;
    expect(row.status).toBe('delivered');
    expect(row.delivered_at).not.toBeNull();
  });

  it('SPEC-1-05-A3 a failure stores its class, plain reason and segments', async () => {
    const m = await sent();
    await run(st(m.sid, 'undelivered', { errorCode: '30007', segments: 2 }));
    const [row] =
      await tdb.admin`select status, error_class, error_message, segments from messages where id = ${m.id}`;
    expect(row).toMatchObject({ status: 'failed', error_class: 'carrier_filtered', segments: 2 });
    expect(row.error_message).toContain('spam');
  });

  it('SPEC-1-05-A4 and SPEC-1-06-A6 a carrier "recipient opted out" error opts the contact out', async () => {
    const m = await sent();
    await run(st(m.sid, 'failed', { errorCode: '21610' }));
    expect(await canContact(ctx.ownerA(), m.lead.id, 'sms', NOON, { db: appDb })).toMatchObject({
      allowed: false
    });
    const [c] =
      await tdb.admin`select source from consents where contact_id = ${m.lead.id} and kind = 'opt_out'`;
    expect(c.source).toBe('carrier_block');
  });

  it("SPEC-1-05-A5 a callback for another tenant's message changes nothing", async () => {
    const m = await sent();
    await run(
      event({
        kind: 'status',
        event: { providerId: m.sid, status: 'delivered', fromE164: '+15555550200' }
      })
    );
    const [row] = await tdb.admin`select status from messages where id = ${m.id}`;
    expect(row.status).toBe('sent');
  });
});

describe('SPEC-1-06 opt-out keywords', () => {
  const inbound = (from: string, body: string, sid: string, flags: object) => ({
    kind: 'inbound',
    event: {
      providerId: sid,
      fromE164: from,
      toE164: '+15555550111',
      body,
      isStop: false,
      isHelp: false,
      ...flags
    }
  });
  const stop = (p: string, sid: string) => event(inbound(p, 'STOP', sid, { isStop: true }));
  const start = (p: string, sid: string) => event(inbound(p, 'START', sid, { isStart: true }));
  const can = (id: string) => canContact(ctx.ownerA(), id, 'sms', NOON, { db: appDb });

  it('SPEC-1-06-A1 STOP opts out this tenant only', async () => {
    const lead = await newLead();
    const other = await newLead(true, IDS.tenantB);
    await run(stop(lead.phone, 'SM-S1'));
    expect(await can(lead.id)).toMatchObject({ allowed: false });
    const b = await canContact(ctx.ownerB(), other.id, 'sms', NOON, { db: appDb });
    expect(b).toEqual({ allowed: true });
  });

  it('SPEC-1-06-A2 START from the same number lifts the opt-out and is logged', async () => {
    const lead = await newLead();
    await run(stop(lead.phone, 'SM-S2'));
    await run(start(lead.phone, 'SM-ST2'));
    expect(await can(lead.id)).toEqual({ allowed: true });
    const [c] =
      await tdb.admin`select source from consents where contact_id = ${lead.id} and kind = 'express_written' order by captured_at desc limit 1`;
    expect(c.source).toBe('sms_keyword_start');
    expect(
      await tdb.admin`select 1 from messages where provider_message_id = 'SM-ST2'`
    ).toHaveLength(1);
  });

  it('SPEC-1-06-A3 START from a person who never consented creates no consent', async () => {
    const lead = await newLead(false);
    await run(start(lead.phone, 'SM-ST3'));
    expect(
      await tdb.admin`select 1 from consents where contact_id = ${lead.id} and kind = 'express_written'`
    ).toHaveLength(0);
    expect(await can(lead.id)).toMatchObject({ allowed: false });
  });

  it('SPEC-1-06-A5 HELP replies with the business name and how to stop', async () => {
    const lead = await newLead();
    sms.sent.length = 0;
    await run(event(inbound(lead.phone, 'HELP', 'SM-H1', { isHelp: true })));
    expect(sms.sent.at(-1)?.body).toContain('Tenant A');
    expect(sms.sent.at(-1)?.body.toLowerCase()).toContain('stop');
  });

  it('SPEC-1-06-A7 a repeated STOP sends one confirmation', async () => {
    const lead = await newLead();
    sms.sent.length = 0;
    await run(stop(lead.phone, 'SM-R1'));
    await run(stop(lead.phone, 'SM-R2'));
    expect(sms.sent.filter((s) => s.toE164 === lead.phone)).toHaveLength(1);
  });

  it('SPEC-1-06 a custom STOP reply template is used', async () => {
    await tdb.admin`insert into tenant_messaging_settings (tenant_id, stop_reply) values (${IDS.tenantA}, 'Tenant A: you are off our list.') on conflict (tenant_id) do update set stop_reply = excluded.stop_reply`;
    const lead = await newLead();
    sms.sent.length = 0;
    await run(stop(lead.phone, 'SM-T1'));
    expect(sms.sent.at(-1)?.body).toBe('Tenant A: you are off our list.');
    await tdb.admin`update tenant_messaging_settings set stop_reply = null where tenant_id = ${IDS.tenantA}`;
  });
});

describe('SPEC-1-11 cost and caps', () => {
  const at = new Date('2026-11-15T20:00:00Z');
  beforeAll(async () => {
    await tdb.admin`delete from messages where channel = 'sms' and direction = 'outbound'`;
  });
  async function decide(tenantId: string, replyToInbound = false, now = at) {
    return withTenant(
      { tenantId, role: 'system' },
      (tx) => smsCapDecision(tx, tenantId, now, { replyToInbound }),
      { db: workerDb }
    );
  }
  async function insertSms(
    tenantId: string,
    micros: number,
    createdAt: string,
    pricedMicros: number | null = null
  ) {
    await tdb.admin`insert into messages (tenant_id, channel, direction, actor_type, from_address, to_address, body, status, est_cost_micros, price_micros, created_at)
      values (${tenantId}, 'sms', 'outbound', 'system', '+15555550111', '+15555557777', 'x', 'sent', ${micros}, ${pricedMicros}, ${createdAt})`;
  }

  it('SPEC-1-11-A1 and SPEC-1-11-A2 at the cap texts are refused, and calls count too', async () => {
    await tdb.admin`update tenants set monthly_spend_cap_cents = 100, timezone = 'UTC' where id = ${IDS.tenantA}`;
    await insertSms(IDS.tenantA, 400_000, '2026-11-10T10:00:00Z'); // 40 cents
    expect(await decide(IDS.tenantA)).toMatchObject({ allowed: true, usedCents: 40 });
    await tdb.admin`insert into calls (tenant_id, direction, status, started_at, cost_cents, provider, provider_call_id, from_e164, to_e164)
      values (${IDS.tenantA}, 'outbound', 'completed', '2026-11-11T10:00:00Z', 70, 'fake', 'c-cap', '+15555550111', '+15555557777')`.catch(
      async () => {
        await tdb.admin`update calls set cost_cents = 70, started_at = '2026-11-11T10:00:00Z' where tenant_id = ${IDS.tenantA} and id = (select id from calls where tenant_id = ${IDS.tenantA} limit 1)`;
      }
    );
    expect(await decide(IDS.tenantA)).toMatchObject({ allowed: false, reason: 'spend_cap' });
  });

  it('SPEC-1-11-A6 an opt-out confirmation is allowed at the cap and still counted', async () => {
    const d = await decide(IDS.tenantA, true);
    expect(d.allowed).toBe(true);
    expect(d.usedCents).toBeGreaterThanOrEqual(100);
  });

  it('SPEC-1-11-A5 spend never includes another tenant', async () => {
    await tdb.admin`update tenants set monthly_spend_cap_cents = 1000, timezone = 'UTC' where id = ${IDS.tenantB}`;
    expect(await decide(IDS.tenantB)).toMatchObject({ allowed: true, usedCents: 0 });
  });

  it('SPEC-1-11-A3 the 80 percent warning fires once per month', async () => {
    await tdb.admin`delete from tenant_messaging_settings where tenant_id = ${IDS.tenantB}`;
    await tdb.admin`update tenants set monthly_spend_cap_cents = 100 where id = ${IDS.tenantB}`;
    await insertSms(IDS.tenantB, 850_000, '2026-11-05T10:00:00Z'); // 85 cents
    const fire = () =>
      withTenant(sysB, (tx) => maybeWarnCap80(tx, IDS.tenantB, at), { db: workerDb });
    expect(await fire()).toBe(true);
    expect(await fire()).toBe(false);
  });

  it('SPEC-1-11-A7 a price true-up applies once', async () => {
    await insertSms(IDS.tenantB, 100_000, '2026-11-06T10:00:00Z');
    const [{ id }] =
      await tdb.admin`select id from messages where tenant_id = ${IDS.tenantB} and price_micros is null limit 1`;
    const apply = () =>
      withTenant(
        sysB,
        (tx) => applyPrice(tx, id, { segments: 2, priceMicros: 16_000, unit: 'USD' }),
        { db: workerDb }
      );
    expect(await apply()).toBe(true);
    expect(await apply()).toBe(false);
  });

  it('SPEC-1-11-A8 the month rolls over at local midnight of the tenant timezone', async () => {
    await tdb.admin`update tenants set timezone = 'America/Los_Angeles', monthly_spend_cap_cents = 100000 where id = ${IDS.tenantA}`;
    await tdb.admin`delete from messages where tenant_id = ${IDS.tenantA} and channel = 'sms' and direction = 'outbound' and body = 'x'`;
    await insertSms(IDS.tenantA, 1_000_000, '2026-12-01T03:00:00Z'); // 7 pm Nov 30 in LA: last month
    const nov = await decide(IDS.tenantA, false, new Date('2026-12-01T03:30:00Z'));
    expect(nov.usedCents).toBeGreaterThanOrEqual(100);
    const dec = await decide(IDS.tenantA, false, new Date('2026-12-01T09:00:00Z')); // 1 am Dec 1 in LA
    expect(dec.usedCents).toBe(0);
  });

  it('SPEC-1-11 sendSms stores a segment count and an estimate', async () => {
    const lead = await newLead();
    await tdb.admin`update tenants set monthly_spend_cap_cents = null where id = ${IDS.tenantA}`;
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'a'.repeat(161), idempotencyKey: `c${n}` },
      { provider: sms, now: NOON, gate }
    );
    expect(r.status).toBe('sent');
    const [m] =
      await tdb.admin`select segments, est_cost_micros, price_estimated from messages where contact_id = ${lead.id}`;
    expect(m.segments).toBe(2);
    expect(Number(m.est_cost_micros)).toBe(2 * (8300 + 3000));
    expect(m.price_estimated).toBe(true);
  });
});

describe('SPEC-1-05-A6 reconcile and SPEC-1-06-A8 merge', () => {
  it('SPEC-1-05-A6 a message stuck in sent is resolved by the reconcile job', async () => {
    await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status) values (${IDS.tenantA}, '+15555550333', 'twilio', 'PNrec', 'sms', 'approved')`;
    const lead = await newLead();
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `rec${n}` },
      { provider: sms, now: NOON, gate }
    );
    if (r.status !== 'sent') throw new Error('setup');
    const fresh = await reconcileStuckSent(sysA, { provider: sms, db: workerDb });
    expect(fresh.resolved).toBe(0); // sent just now: not stuck yet
    sms.statuses.set(r.providerId, { status: 'delivered' });
    await tdb.admin`update messages set sent_at = now() - interval '45 minutes' where id = ${r.messageId}`;
    const out = await reconcileStuckSent(sysA, { provider: sms, db: workerDb });
    expect(out.resolved).toBeGreaterThanOrEqual(1);
    const [m] = await tdb.admin`select status from messages where id = ${r.messageId}`;
    expect(m.status).toBe('delivered');
  });

  it('SPEC-1-05-A6 the scheduled sweep finds stuck texts across tenants', async () => {
    const lead = await newLead();
    const r = await sendSms(
      sysA,
      { contactId: lead.id, module: 'alex_core', body: 'hi', idempotencyKey: `sw${n}` },
      { provider: sms, now: NOON, gate }
    );
    if (r.status !== 'sent') throw new Error('setup');
    sms.statuses.set(r.providerId, { status: 'delivered' });
    await tdb.admin`update messages set sent_at = now() - interval '2 hours' where id = ${r.messageId}`;
    const out = await reconcileAllTenants({ provider: sms, db: workerDb });
    expect(out.resolved).toBeGreaterThanOrEqual(1);
    const [m] = await tdb.admin`select status from messages where id = ${r.messageId}`;
    expect(m.status).toBe('delivered');
  });

  it('SPEC-1-06-A8 a contact merge keeps opt-outs and carries no consent', async () => {
    const survivor = await newLead(false);
    const loser = await newLead(true);
    await revokeConsent(
      ctx.ownerA(),
      { contactId: loser.id, channel: 'sms', source: 'sms_keyword' },
      { db: appDb }
    );
    await mergeContacts(ctx.ownerA(), survivor.id, loser.id, { db: appDb });
    expect(await canContact(ctx.ownerA(), survivor.id, 'sms', NOON, { db: appDb })).toMatchObject({
      allowed: false
    });
    const grants =
      await tdb.admin`select 1 from consents where contact_id = ${survivor.id} and kind = 'express_written'`;
    expect(grants).toHaveLength(0);
    const optouts =
      await tdb.admin`select 1 from consents where contact_id = ${survivor.id} and kind = 'opt_out'`;
    expect(optouts.length).toBeGreaterThanOrEqual(1);
  });
});
