import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { contacts } from '@/server/db/schema';
import { addDncEntry, recordConsent, revokeConsent } from '@/server/consent';
import { checkOutbound } from '@/server/outbound';
import type { OutboundRequest } from '@/server/outbound';
import { withTenant } from '@/server/tenancy';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// P0-12: one test per refusal reason in outbound/gate.ts, plus one test that proves the documented order.
let tdb: TestDatabase;
let db: Db;
const MIDDAY = new Date('2026-10-26T18:00:00Z'); // 11:00 PDT, tenant A
const LATE = new Date('2026-10-27T05:00:00Z'); // 22:00 PDT

beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = tdb.urls.app;
  process.env.DATABASE_URL_AUTH = tdb.authUrl;
  process.env.DATABASE_URL_WORKER = tdb.urls.worker;
  process.env.BETTER_AUTH_SECRET = 'integration-only-secret-not-for-real-use';
  process.env.APP_ENCRYPTION_KEY = 'integration-only-encryption-key-not-real';
  db = createDb(tdb.app);
});
afterAll(async () => {
  await tdb?.drop();
});

const sql = () => tdb.admin;
let seq = 0;
async function contact(consent: 'phone_call' | 'sms' | null = 'phone_call') {
  seq += 1;
  const [c] = await withTenant(
    ctx.ownerA(),
    (tx) =>
      tx
        .insert(contacts)
        .values({
          tenantId: IDS.tenantA,
          firstName: `Matrix ${seq}`,
          primaryPhoneE164: `+1555555${String(7000 + seq)}`
        })
        .returning(),
    { db }
  );
  if (consent) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: consent,
        source: 'form',
        capturedText: 'ok',
        capturedAt: new Date('2026-10-01T00:00:00Z')
      },
      { db }
    );
  }
  return c;
}
const gate = (
  contactId: string,
  over: Partial<OutboundRequest> = {},
  opts: Parameters<typeof checkOutbound>[3] = {},
  now = MIDDAY
) =>
  checkOutbound(
    ctx.ownerA(),
    { contactId, channel: 'phone_call', module: 'alex_core', ...over },
    now,
    { db, outboundEnabled: true, ...opts }
  );
const deny = (reason: string) => ({ allowed: false, reason });

// Switches. Each returns an undo so a test leaves the tenant clean.
const on = {
  globalPause: () =>
    sql()`update platform_settings set outbound_paused = true, paused_at = now(), reason = 'matrix test'`,
  tenantKill: () =>
    sql()`update tenant_modules set config = config || '{"outbound_kill_switch":true}'::jsonb where tenant_id = ${IDS.tenantA} and module_key = 'platform'`,
  offboarded: () => sql()`update tenants set offboarded_at = now() where id = ${IDS.tenantA}`,
  suspended: () => sql()`update tenants set status = 'suspended' where id = ${IDS.tenantA}`,
  spendCap: () => sql()`update tenants set monthly_spend_cap_cents = 0 where id = ${IDS.tenantA}`,
  alexPaused: () => sql()`update alex_configs set paused = true where tenant_id = ${IDS.tenantA}`
};
const off = {
  globalPause: () =>
    sql()`update platform_settings set outbound_paused = false, paused_at = null, reason = null`,
  tenantKill: () =>
    sql()`update tenant_modules set config = config - 'outbound_kill_switch' where tenant_id = ${IDS.tenantA} and module_key = 'platform'`,
  offboarded: () => sql()`update tenants set offboarded_at = null where id = ${IDS.tenantA}`,
  suspended: () => sql()`update tenants set status = 'active' where id = ${IDS.tenantA}`,
  spendCap: () =>
    sql()`update tenants set monthly_spend_cap_cents = null where id = ${IDS.tenantA}`,
  alexPaused: () => sql()`update alex_configs set paused = false where tenant_id = ${IDS.tenantA}`
};
async function only<T>(key: keyof typeof on, fn: () => Promise<T>): Promise<T> {
  await on[key]();
  try {
    return await fn();
  } finally {
    await off[key]();
  }
}

describe('P0-12 gate coverage matrix: one test per refusal reason', () => {
  it('outbound_disabled: env kill switch', async () => {
    const c = await contact();
    expect(await gate(c.id, {}, { outboundEnabled: false })).toEqual(deny('outbound_disabled'));
  });
  it('outbound_disabled: tenant kill switch without offboarding', async () => {
    const c = await contact();
    expect(await only('tenantKill', () => gate(c.id))).toEqual(deny('outbound_disabled'));
  });
  it('global_pause', async () => {
    const c = await contact();
    expect(await only('globalPause', () => gate(c.id))).toEqual(deny('global_pause'));
  });
  it('tenant_kill: kill switch on an offboarded tenant', async () => {
    const c = await contact();
    await on.offboarded();
    try {
      expect(await only('tenantKill', () => gate(c.id))).toEqual(deny('tenant_kill'));
    } finally {
      await off.offboarded();
    }
  });
  it('tenant_suspended', async () => {
    const c = await contact();
    expect(await only('suspended', () => gate(c.id))).toEqual(deny('tenant_suspended'));
  });
  it('spend_cap: calls', async () => {
    const c = await contact();
    expect(await only('spendCap', () => gate(c.id))).toEqual(deny('spend_cap'));
  });
  it('SPEC-1-11-A1 spend_cap: texts count toward the cap, but a STOP or HELP reply is exempt', async () => {
    const t = await contact('sms');
    expect(await only('spendCap', () => gate(t.id, { channel: 'sms' }))).toEqual(deny('spend_cap'));
    const reply = await only('spendCap', () =>
      gate(t.id, { channel: 'sms' }, { replyToInbound: true })
    );
    expect(reply).not.toEqual(deny('spend_cap'));
  });
  it('module_off', async () => {
    const c = await contact();
    expect(await gate(c.id, { module: 'reactivation' })).toEqual(deny('module_off'));
  });
  it('alex_paused', async () => {
    const c = await contact();
    expect(await only('alexPaused', () => gate(c.id))).toEqual(deny('alex_paused'));
  });
  it('sms_not_approved', async () => {
    const c = await contact('sms');
    expect(await gate(c.id, { channel: 'sms' })).toEqual(deny('sms_not_approved'));
  });
  it('rate_cap', async () => {
    const c = await contact();
    for (const h of [1, 2, 3]) {
      await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at)
        values (${IDS.tenantA}, ${c.id}, 'fake', ${`mx-${c.id}-${h}`}, 'outbound', ${new Date(MIDDAY.getTime() - h * 3_600_000).toISOString()})`;
    }
    expect(await gate(c.id)).toEqual(deny('rate_cap'));
  });
  it('no_consent', async () => {
    const c = await contact(null);
    expect(await gate(c.id)).toEqual(deny('no_consent'));
  });
  it('consent_revoked', async () => {
    const c = await contact();
    await revokeConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: 'phone_call',
        source: 'staff',
        capturedText: 'revoked'
      },
      { db }
    );
    expect(await gate(c.id)).toEqual(deny('consent_revoked'));
  });
  it('opted_out', async () => {
    const c = await contact();
    await revokeConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: 'phone_call',
        source: 'call',
        capturedText: 'stop'
      },
      { db }
    );
    expect(await gate(c.id)).toEqual(deny('opted_out'));
  });
  it('internal_dnc: number on the list, contact not linked', async () => {
    const c = await contact();
    await addDncEntry(
      ctx.ownerA(),
      { e164: c.primaryPhoneE164 as string, source: 'staff' },
      { db }
    );
    expect(await gate(c.id)).toEqual(deny('internal_dnc'));
  });
  it('quiet_hours', async () => {
    const c = await contact();
    expect(await gate(c.id, {}, {}, LATE)).toMatchObject(deny('quiet_hours'));
  });
});

describe('P0-12 gate order', () => {
  it('peels one condition at a time and gets the next reason in the documented order', async () => {
    const c = await contact(null);
    // Calls: stack every config condition plus a missing consent, then remove them top to bottom.
    await on.globalPause();
    await on.offboarded();
    await on.tenantKill();
    await on.suspended();
    await on.spendCap();
    await on.alexPaused();
    const seen: string[] = [];
    const reason = async (opts: Parameters<typeof checkOutbound>[3] = {}, module = 'alex_core') => {
      const d = await gate(c.id, { module: module as OutboundRequest['module'] }, opts);
      seen.push(d.allowed ? 'allowed' : d.reason);
    };
    try {
      await reason({ outboundEnabled: false });
      await reason(); // global_pause
      await off.globalPause();
      await reason(); // tenant_kill
      await off.offboarded();
      await reason(); // outbound_disabled (kill switch, not offboarded)
      await off.tenantKill();
      await reason(); // tenant_suspended
      await off.suspended();
      await reason(); // spend_cap
      await off.spendCap();
      await reason({}, 'reactivation'); // module_off, ahead of alex_paused
      await reason(); // alex_paused
      await off.alexPaused();
      await reason(); // no_consent
    } finally {
      for (const k of Object.keys(off) as (keyof typeof off)[]) await off[k]();
    }
    expect(seen).toEqual([
      'outbound_disabled',
      'global_pause',
      'tenant_kill',
      'outbound_disabled',
      'tenant_suspended',
      'spend_cap',
      'module_off',
      'alex_paused',
      'no_consent'
    ]);
  });
});

// T1-D (SPEC-1-AUTO): refusals that apply only when the AI starts a send (initiator 'ai').
describe('SPEC-1-AUTO gate refusals: one test per new reason', () => {
  const ai = { initiator: 'ai' as const };
  async function aiContact(opts: { origin?: string | null; channel?: 'sms' | 'phone_call' } = {}) {
    const channel = opts.channel ?? 'sms';
    const c = await contact(channel);
    const origin = opts.origin === undefined ? 'inbound_inquiry' : opts.origin;
    await sql()`update contacts set lead_origin = ${origin} where id = ${c.id}`;
    return c;
  }
  // Every call starts from the defaults, so tests do not depend on order.
  const settings = async (patch = '') => {
    await sql()`delete from tenant_autonomy_settings where tenant_id = ${IDS.tenantA}`;
    await sql().unsafe(
      `insert into tenant_autonomy_settings (tenant_id, ai_text_enabled, ai_call_enabled, human_line_e164)
       values ('${IDS.tenantA}', true, true, '+15555550177')`
    );
    if (patch) {
      await sql().unsafe(
        `update tenant_autonomy_settings set ${patch} where tenant_id = '${IDS.tenantA}'`
      );
    }
  };
  const reset = () => sql()`delete from tenant_autonomy_settings where tenant_id = ${IDS.tenantA}`;
  const insertMessages = async (contactId: string, n: number) => {
    for (let i = 0; i < n; i += 1) {
      await sql()`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, provider, status, created_at)
        values (${IDS.tenantA}, ${contactId}, 'sms', 'outbound', 'alex', '+15555550100', '+15555550101', 'x', 'twilio', 'sent', ${new Date(MIDDAY.getTime() - (i + 1) * 60_000).toISOString()})`;
    }
  };
  beforeAll(async () => {
    await sql()`update phone_numbers set a2p_status = 'approved' where tenant_id = ${IDS.tenantA}`;
  });
  afterAll(async () => {
    await sql()`update phone_numbers set a2p_status = 'not_registered' where tenant_id = ${IDS.tenantA}`;
    await reset();
  });

  it('SPEC-1-AUTO-A7 ai_text_off: with no settings row the AI cannot text, a person still can', async () => {
    await reset();
    const c = await aiContact();
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('ai_text_off'));
    expect(await gate(c.id, { channel: 'sms' })).toEqual({ allowed: true });
  });
  it('ai_call_off: the call switch is separate from the text switch', async () => {
    await reset();
    await sql()`insert into tenant_autonomy_settings (tenant_id, ai_text_enabled) values (${IDS.tenantA}, true)`;
    const c = await aiContact({ channel: 'phone_call' });
    expect(await gate(c.id, { channel: 'phone_call', ...ai })).toEqual(deny('ai_call_off'));
  });
  it('SPEC-1-AUTO-A6 lead_not_eligible: scraped, purchased and unknown origins are refused', async () => {
    await settings();
    for (const origin of ['scraped', 'purchased', null]) {
      const c = await aiContact({ origin });
      expect(await gate(c.id, { channel: 'sms', ...ai }), String(origin)).toEqual(
        deny('lead_not_eligible')
      );
    }
    const ok = await aiContact({ origin: 'inbound_inquiry' });
    expect(await gate(ok.id, { channel: 'sms', ...ai })).toEqual({
      allowed: true
    });
  });
  it('ai_paused: pausing one person stops only the AI for that person', async () => {
    await settings();
    const c = await aiContact();
    await sql()`update contacts set ai_paused_at = now() where id = ${c.id}`;
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('ai_paused'));
    expect(await gate(c.id, { channel: 'sms' })).toEqual({ allowed: true });
  });
  it('ai_contact_stopped: a stop beats a pause', async () => {
    await settings();
    const c = await aiContact();
    await sql()`update contacts set ai_paused_at = now(), ai_contact_stopped_at = now() where id = ${c.id}`;
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('ai_contact_stopped'));
  });
  it('SPEC-1-AUTO-A5 ai_attempt_cap: the day cap, then the week cap', async () => {
    await settings('max_ai_texts_per_lead_day = 2, max_ai_texts_per_lead_week = 4');
    const c = await aiContact();
    await insertMessages(c.id, 1);
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual({
      allowed: true
    });
    await insertMessages(c.id, 1);
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('ai_attempt_cap'));
    const w = await aiContact();
    for (const days of [2, 3, 4, 5]) {
      await sql()`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, provider, status, created_at)
        values (${IDS.tenantA}, ${w.id}, 'sms', 'outbound', 'alex', '+15555550100', '+15555550101', 'x', 'twilio', 'sent', ${new Date(MIDDAY.getTime() - days * 86_400_000).toISOString()})`;
    }
    expect(await gate(w.id, { channel: 'sms', ...ai })).toEqual(deny('ai_attempt_cap'));
  });
  it('ai_daily_cap: the client-wide limit counts every person', async () => {
    // Park earlier outbound rows 60 days before the gate's fixed clock. Shifting them relative to their own
    // created_at made the result depend on the wall-clock time the suite runs (rows landed inside the 24h window).
    const parked = new Date(MIDDAY.getTime() - 60 * 86_400_000).toISOString();
    await sql()`update messages set created_at = ${parked} where tenant_id = ${IDS.tenantA} and direction = 'outbound'`;
    await sql()`update calls set started_at = ${parked} where tenant_id = ${IDS.tenantA} and direction = 'outbound'`;
    await settings('max_ai_contacts_per_day = 3');
    const other = await aiContact();
    await insertMessages(other.id, 1);
    const c = await aiContact();
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual({
      allowed: true
    });
    await insertMessages(other.id, 0);
    await sql()`update tenant_autonomy_settings set max_ai_contacts_per_day = 1 where tenant_id = ${IDS.tenantA}`;
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('ai_daily_cap'));
  });
  it('SPEC-1-AUTO-A1 an AI text without stored consent is refused after every AI check passes', async () => {
    await settings();
    const c = await contact(null);
    await sql()`update contacts set lead_origin = 'inbound_inquiry' where id = ${c.id}`;
    expect(await gate(c.id, { channel: 'sms', ...ai })).toEqual(deny('no_consent'));
  });
  it('SPEC-1-09-A3 a tenant narrowing to 9 AM to 6 PM denies 10 AM-later hours and cannot be wider than default', async () => {
    const c = await contact('sms');
    await sql()`insert into tenant_quiet_hours (tenant_id, quiet_start_minute, quiet_end_minute) values (${IDS.tenantA}, 540, 1080)
      on conflict (tenant_id) do update set quiet_start_minute = 540, quiet_end_minute = 1080`;
    try {
      // 8:30 AM PDT = 15:30Z: open by default, closed for the narrowed tenant.
      const early = new Date('2026-10-26T15:30:00Z');
      expect(await gate(c.id, { channel: 'sms' }, {}, early)).toMatchObject(deny('quiet_hours'));
      // 11:00 AM PDT stays open.
      expect(await gate(c.id, { channel: 'sms' })).toEqual({ allowed: true });
      // Wider than the default cannot be stored.
      await expect(
        sql()`update tenant_quiet_hours set quiet_start_minute = 420 where tenant_id = ${IDS.tenantA}`
      ).rejects.toThrow();
    } finally {
      await sql()`delete from tenant_quiet_hours where tenant_id = ${IDS.tenantA}`;
    }
  });
  it('SPEC-1-09-A7 the decision records the rule table version', async () => {
    const c = await contact('sms');
    await gate(c.id, { channel: 'sms' });
    const rows =
      await sql()`select meta from activities where contact_id = ${c.id} and meta->>'check' = 'can_contact'`;
    expect(rows[0]?.meta.ruleVersion).toBe('2026-10-26-draft');
  });
});

describe('T1-G Phase 1 gate gaps', () => {
  // 8:30 PM EDT on 2026-10-26: open under the 8 AM to 9 PM default, closed under 8 AM to 8 PM.
  const EVENING_EAST = new Date('2026-10-27T00:30:00Z');
  async function inState(state: string) {
    const c = await contact('phone_call');
    await sql()`update contacts set address = ${sql().json({ state })}, timezone = 'America/New_York' where id = ${c.id}`;
    return c;
  }
  it('SPEC-1-09-A2 FL, MD and OK contacts are denied at 8:30 PM local and other states are allowed', async () => {
    for (const state of ['FL', 'MD', 'OK']) {
      const c = await inState(state);
      expect(await gate(c.id, {}, {}, EVENING_EAST)).toMatchObject(deny('quiet_hours'));
    }
    for (const state of ['GA', 'NY', 'TX']) {
      const c = await inState(state);
      expect(await gate(c.id, {}, {}, EVENING_EAST)).toEqual({ allowed: true });
    }
    // A lower-case state with spaces is still read as FL.
    const c = await inState(' fl ');
    expect(await gate(c.id, {}, {}, EVENING_EAST)).toMatchObject(deny('quiet_hours'));
  });
  it('SPEC-1-11-A2 texts and calls both count toward the shared monthly cap', async () => {
    const c = await contact('phone_call');
    const t = await contact('sms');
    await sql()`update tenants set monthly_spend_cap_cents = 100 where id = ${IDS.tenantA}`;
    try {
      // 60 cents of calls alone stays under the 100 cent cap for both channels.
      await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, cost_cents)
        values (${IDS.tenantA}, ${c.id}, 'fake', ${`cap-${c.id}`}, 'outbound', ${new Date(MIDDAY.getTime() - 86_400_000).toISOString()}, 60)`;
      expect(await gate(c.id)).not.toEqual(deny('spend_cap'));
      expect(await gate(t.id, { channel: 'sms' })).not.toEqual(deny('spend_cap'));
      // 40 cents of texts on top reaches the cap: a call and a text are both refused.
      await sql()`insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address,
        to_address, body, status, est_cost_micros, created_at)
        values (${IDS.tenantA}, ${t.id}, 'sms', 'outbound', 'automation', '+15550000001', '+15550000002',
          'cap test', 'sent', 400000, ${new Date(MIDDAY.getTime() - 3_600_000).toISOString()})`;
      expect(await gate(c.id)).toEqual(deny('spend_cap'));
      expect(await gate(t.id, { channel: 'sms' })).toEqual(deny('spend_cap'));
    } finally {
      await sql()`update tenants set monthly_spend_cap_cents = null where id = ${IDS.tenantA}`;
      await sql()`delete from messages where tenant_id = ${IDS.tenantA} and body = 'cap test'`;
      await sql()`update calls set cost_cents = 0 where provider_call_id = ${`cap-${c.id}`}`;
    }
  });
});

describe('O-2 gate blocks carry the rule version', () => {
  it('a config refusal (kill switch) records meta.ruleVersion on its activity row', async () => {
    const c = await contact();
    await gate(c.id, {}, { outboundEnabled: false });
    const rows =
      await sql()`select meta from activities where contact_id = ${c.id} and meta->>'check' = 'outbound_gate'`;
    expect(rows[0]?.meta.ruleVersion).toBe('2026-10-26-draft');
  });
});
