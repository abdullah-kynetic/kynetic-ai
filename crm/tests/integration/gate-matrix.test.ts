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
const awayJson = JSON.stringify({
  enabled: true,
  from: '2026-10-20',
  until: '2026-10-30',
  dailySummary: true,
  alerts: { urgentCalls: true, quoteReplies: true, pickupsWaiting: false }
});
const on = {
  shopAway: () =>
    sql()`insert into presence_items (tenant_id, kind, title, notes) values (${IDS.tenantA}, 'profile', 'Away mode (shop setting)', ${awayJson})`,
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
  shopAway: () => sql()`delete from presence_items where tenant_id = ${IDS.tenantA}`,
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
  it('shop_away', async () => {
    const c = await contact();
    expect(await only('shopAway', () => gate(c.id))).toEqual(deny('shop_away'));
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
  it('spend_cap: calls only', async () => {
    const c = await contact();
    expect(await only('spendCap', () => gate(c.id))).toEqual(deny('spend_cap'));
    const t = await contact('sms');
    const text = await only('spendCap', () => gate(t.id, { channel: 'sms' }));
    expect(text).not.toEqual(deny('spend_cap'));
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
      { contactId: c.id, channel: 'phone_call', source: 'staff', capturedText: 'revoked' },
      { db }
    );
    expect(await gate(c.id)).toEqual(deny('consent_revoked'));
  });
  it('opted_out', async () => {
    const c = await contact();
    await revokeConsent(
      ctx.ownerA(),
      { contactId: c.id, channel: 'phone_call', source: 'call', capturedText: 'stop' },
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
    await on.shopAway();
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
      await reason(); // shop_away
      await off.shopAway();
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
      'shop_away',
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
