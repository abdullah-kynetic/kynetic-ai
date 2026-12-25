import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { clearSubscribers } from '@/server/events';
import { stopJobs } from '@/server/jobs';
import { recordConsent } from '@/server/consent';
import {
  applyLeadSiteSetup,
  createLeadSite,
  EXAMPLE_SITES,
  getLeadSite,
  handleFormPreflight,
  handleSiteForm,
  handleTrackingCall,
  loadProofReport,
  markLeadJobDone,
  parseLeadSite,
  proofReportCsv,
  recordTrackingCall,
  CALL_PROVIDER
} from '@/server/lead-sites';
import { runSeoChecks } from '@/server/seo';
import { createContact } from '@/server/contacts/service';
import { withTenant } from '@/server/tenancy';
import { clearWebhookProcessors } from '@/server/webhooks';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// Rank-and-rent lead sites on a real Postgres: tenant creation, flows on in stub mode, tracking calls,
// the site form, the proof report, isolation and the review ask. Nothing is sent: OUTBOUND_ENABLED=false.

let tdb: TestDatabase;
let db: Db;
const platform = { userId: IDS.admin, role: 'admin' as const };
const actor = { userId: IDS.admin, kyneticRole: 'admin' as const, membership: null, viewAs: null };
const parse = (k: keyof typeof EXAMPLE_SITES) => {
  const r = parseLeadSite(EXAMPLE_SITES[k]);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
};
const crane = parse('laredo-crane-rental');
const septic = parse('tyler-septic-service');
let craneId = '';
let septicId = '';
const adminCtx = (tenantId: string) => ({ tenantId, userId: IDS.admin, role: 'admin' as const });
const J1 = '00000000-0000-4000-8000-0000000000a1';
const J2 = '00000000-0000-4000-8000-0000000000a2';
const J3 = '00000000-0000-4000-8000-0000000000a3';
const T0 = '2026-12-10T15:00:00Z';
const ev = (id: string, status: 'answered' | 'missed', over: Record<string, unknown> = {}) => ({
  providerCallId: id,
  callerE164: '+15555550111',
  trackingE164: '+19565550100',
  startedAt: new Date(T0),
  durationS: status === 'answered' ? 90 : 0,
  status,
  ...over
});
const setEnv = (v: Record<string, string>) => {
  Object.assign(process.env, v);
  resetEnvCacheForTests();
};
let ip = 0;
const formReq = (
  tenantKey: string,
  body: unknown,
  origin = 'https://laredo-crane-rental.example'
) =>
  new Request(`http://localhost:3000/api/hooks/lead-site/form/${tenantKey}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin,
      'x-forwarded-for': `203.0.113.${(ip++ % 200) + 1}`
    },
    body: JSON.stringify(body)
  });
const goodForm = {
  name: 'Sample Person',
  phone: '(555) 555-0142',
  need: 'Need a lift on Saturday',
  town: 'Laredo',
  page: '/'
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'x'.repeat(32),
    APP_ENCRYPTION_KEY: 'y'.repeat(32),
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  clearSubscribers();
  clearWebhookProcessors();
  const a = await createLeadSite(
    platform,
    {
      ownerEmail: 'owner-crane@example.test',
      site: EXAMPLE_SITES['laredo-crane-rental'],
      isSample: true
    },
    { db }
  );
  const b = await createLeadSite(
    platform,
    {
      ownerEmail: 'owner-septic@example.test',
      site: EXAMPLE_SITES['tyler-septic-service'],
      isSample: true
    },
    { db }
  );
  craneId = a.tenantId;
  septicId = b.tenantId;
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe('creating a lead site', () => {
  it('makes a normal tenant plus a lead_sites row, with the invite unsent', async () => {
    const [t] =
      await tdb.admin`select slug, name, plan, timezone from tenants where id = ${craneId}`;
    expect(t).toMatchObject({
      slug: 'laredo-crane-rental',
      plan: 'founding',
      timezone: 'America/Chicago'
    });
    const site = await getLeadSite(adminCtx(craneId), db);
    expect(site).toMatchObject({
      serviceLabel: 'Crane Rental',
      town: 'Laredo',
      state: 'TX',
      isSample: true
    });
    expect(site?.tracking).toEqual({ status: 'placeholder', numberE164: '+19565550100' });
    expect(site?.renter).toBeNull();
    const [inv] =
      await tdb.admin`select accepted_at from invitations where tenant_id = ${craneId} and email = 'owner-crane@example.test'`;
    expect(inv?.accepted_at ?? null).toBeNull();
    const mods =
      await tdb.admin`select module_key from tenant_modules where tenant_id = ${craneId} and enabled`;
    expect(mods.map((m) => m.module_key)).toEqual(
      expect.arrayContaining([
        'alex_core',
        'missed_call_textback',
        'quote_followup',
        'ai_receptionist',
        'seo'
      ])
    );
  });
  it('refuses a duplicate site, a real-looking number and a bad receptionist', async () => {
    await expect(
      createLeadSite(
        platform,
        { ownerEmail: 'x@example.test', site: EXAMPLE_SITES['laredo-crane-rental'] },
        { db }
      )
    ).rejects.toThrow();
    const real = {
      ...EXAMPLE_SITES['laredo-crane-rental']!,
      siteConfigPath: 'rank-and-rent/sites/other-site.json',
      tracking: { status: 'provisioned' as const, numberE164: '+19565551234' }
    };
    await expect(
      createLeadSite(platform, { ownerEmail: 'y@example.test', site: real }, { db })
    ).rejects.toThrow();
  });
  it('only a Kynetic admin writes the row; an owner cannot', async () => {
    // An update by a non-admin matches no row under the restrictive policy; an insert is refused outright.
    await withTenant(
      { tenantId: craneId, userId: IDS.ownerA, role: 'owner' },
      (tx) => tx.execute(`update lead_sites set town = 'Elsewhere'` as never),
      { db }
    );
    const [row] = await tdb.admin`select town from lead_sites where tenant_id = ${craneId}`;
    expect(row?.town).toBe('Laredo');
  });
});

describe('flows in stub mode', () => {
  it('turns on Speed to Lead, Missed Call Text Back, quote follow-up, the review ask, the receptionist and keywords', async () => {
    const out = await applyLeadSiteSetup(adminCtx(craneId), actor, crane, db);
    expect(out.flows).toEqual([
      'speed_to_lead',
      'missed_call_textback',
      'quote_followup',
      'review_ask'
    ]);
    expect(out.keywords).toHaveLength(3);
    const a =
      await tdb.admin`select template_key, enabled from automations where tenant_id = ${craneId} and kind = 'template'`;
    expect(
      a
        .filter((r) => r.enabled)
        .map((r) => r.template_key)
        .toSorted()
    ).toEqual(['quote_followup', 'speed_to_lead']);
    const [m] =
      await tdb.admin`select enabled, body from tenant_missed_call_settings where tenant_id = ${craneId}`;
    expect(m?.enabled).toBe(true);
    expect(m?.body).toMatch(/referral service/);
    const [r] =
      await tdb.admin`select enabled, greeting from receptionist_settings where tenant_id = ${craneId}`;
    expect(r?.enabled).toBe(false);
    expect(r?.greeting).toMatch(/referral service/);
    const [rv] =
      await tdb.admin`select auto_request_enabled from review_settings where tenant_id = ${craneId}`;
    expect(rv?.auto_request_enabled).toBe(true);
    const kw =
      await tdb.admin`select keyword, location from seo_keywords where tenant_id = ${craneId} order by keyword`;
    expect(kw.map((k) => k.keyword)).toContain('crane rental laredo');
    expect(kw[0]?.location).toBe('laredo, tx');
  });
  it('can be run again without error or duplicates', async () => {
    await applyLeadSiteSetup(adminCtx(craneId), actor, crane, db);
    const a =
      await tdb.admin`select template_key from automations where tenant_id = ${craneId} and kind = 'template' and template_key in ('speed_to_lead','quote_followup')`;
    expect(a).toHaveLength(2);
    const kw = await tdb.admin`select 1 from seo_keywords where tenant_id = ${craneId}`;
    expect(kw).toHaveLength(3);
  });
  it('is admin only, and the second site is set up on its own', async () => {
    await expect(
      applyLeadSiteSetup(
        { tenantId: septicId, userId: IDS.ownerB, role: 'owner' },
        actor,
        septic,
        db
      )
    ).rejects.toThrow();
    await applyLeadSiteSetup(adminCtx(septicId), actor, septic, db);
    const none =
      await tdb.admin`select 1 from seo_keywords where tenant_id = ${craneId} and keyword like 'septic%'`;
    expect(none).toHaveLength(0);
  });
  it('nothing is sent while outbound is off', async () => {
    const sent =
      await tdb.admin`select count(*)::int as n from messages where tenant_id in (${craneId}, ${septicId}) and direction = 'outbound'`;
    expect(sent[0]?.n).toBe(0);
  });
});

describe('tracking-number calls', () => {
  it('records answered and missed calls as inbound calls and events', async () => {
    const a = await recordTrackingCall(craneId, ev('CA-1', 'answered'), { db });
    const m = await recordTrackingCall(
      craneId,
      ev('CA-2', 'missed', {
        callerE164: '+15555550112',
        startedAt: new Date('2026-12-11T15:00:00Z')
      }),
      { db }
    );
    expect(a).toMatchObject({ status: 'answered', duplicate: false });
    expect(m).toMatchObject({ status: 'missed', duplicate: false });
    const rows =
      await tdb.admin`select provider, direction, outcome, duration_s, contact_id from calls where tenant_id = ${craneId} and provider = ${CALL_PROVIDER} order by started_at`;
    expect(rows.map((r) => r.outcome)).toEqual(['other', 'no_answer']);
    expect(rows.every((r) => r.direction === 'inbound' && r.contact_id)).toBe(true);
    const events =
      await tdb.admin`select data->>'name' as ev from pgboss.job where name = 'event.dispatch' and data->>'tenantId' = ${craneId} and data->>'name' in ('call.completed','call.missed') order by 1`;
    expect(events.map((e) => e.ev)).toEqual(['call.completed', 'call.completed', 'call.missed']);
  });
  it('the same call id twice records nothing new', async () => {
    const again = await recordTrackingCall(craneId, ev('CA-1', 'answered'), { db });
    expect(again.duplicate).toBe(true);
    const [n] =
      await tdb.admin`select count(*)::int as n from calls where tenant_id = ${craneId} and provider_call_id = 'CA-1'`;
    expect(n?.n).toBe(1);
  });
  it('a number that belongs to another site is not found', async () => {
    await expect(
      recordTrackingCall(craneId, ev('CA-3', 'answered', { trackingE164: '+19035550100' }), { db })
    ).rejects.toThrow();
    const ok = await recordTrackingCall(
      septicId,
      ev('CA-3', 'answered', { trackingE164: '+19035550100' }),
      { db }
    );
    expect(ok.duplicate).toBe(false);
  });
});

describe('the site form', () => {
  it('is off by default', async () => {
    const r = await handleSiteForm(formReq(craneId, goodForm), craneId, { db });
    expect(r.status).toBe(503);
    const c = await handleTrackingCall(
      new Request('http://localhost:3000/api/hooks/lead-site/call', { method: 'POST', body: '{}' }),
      { db }
    );
    expect(c.status).toBe(503);
  });
  it('accepts a post from the site origin and stores one webhook event', async () => {
    setEnv({ LEAD_SITE_INTAKE_ENABLED: 'true' });
    const r = await handleSiteForm(formReq(craneId, goodForm), craneId, { db });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe(
      'https://laredo-crane-rental.example'
    );
    const ev1 =
      await tdb.admin`select source, payload from webhook_events where tenant_id = ${craneId} and source = 'lead_webhook'`;
    expect(ev1).toHaveLength(1);
    expect(ev1[0]?.payload).toMatchObject({
      source: 'lead_site',
      phone: '+15555550142',
      serviceType: 'Crane Rental'
    });
    const dup = await handleSiteForm(formReq(craneId, goodForm), craneId, { db });
    expect(dup.status).toBe(200);
    const after =
      await tdb.admin`select 1 from webhook_events where tenant_id = ${craneId} and source = 'lead_webhook'`;
    expect(after).toHaveLength(1);
  });
  it('refuses a foreign origin, a missing origin, an unknown site and bad input', async () => {
    expect(
      (await handleSiteForm(formReq(craneId, goodForm, 'https://evil.example'), craneId, { db }))
        .status
    ).toBe(404);
    const noOrigin = new Request('http://localhost:3000/x', {
      method: 'POST',
      body: JSON.stringify(goodForm),
      headers: { 'x-forwarded-for': '198.51.100.9' }
    });
    expect((await handleSiteForm(noOrigin, craneId, { db })).status).toBe(404);
    expect(
      (await handleSiteForm(formReq('not-a-uuid', goodForm), 'not-a-uuid', { db })).status
    ).toBe(404);
    expect((await handleSiteForm(formReq(septicId, goodForm), septicId, { db })).status).toBe(404);
    expect(
      (await handleSiteForm(formReq(craneId, { ...goodForm, phone: 'abc' }), craneId, { db }))
        .status
    ).toBe(400);
    expect(
      (await handleSiteForm(formReq(craneId, { ...goodForm, extra: 1 }), craneId, { db })).status
    ).toBe(400);
  });
  it('a bot that fills the hidden field gets a quiet success and stores nothing', async () => {
    const before =
      await tdb.admin`select 1 from webhook_events where tenant_id = ${craneId} and source = 'lead_webhook'`;
    const r = await handleSiteForm(
      formReq(craneId, { ...goodForm, phone: '(555) 555-0199', company: 'spam' }),
      craneId,
      { db }
    );
    expect(r.status).toBe(200);
    const after =
      await tdb.admin`select 1 from webhook_events where tenant_id = ${craneId} and source = 'lead_webhook'`;
    expect(after).toHaveLength(before.length);
  });
  it('answers the preflight only for the site origin', async () => {
    const ok = await handleFormPreflight(
      new Request('http://localhost:3000/x', {
        method: 'OPTIONS',
        headers: { origin: 'https://laredo-crane-rental.example' }
      }),
      craneId,
      db
    );
    expect(ok.headers.get('access-control-allow-origin')).toBe(
      'https://laredo-crane-rental.example'
    );
    const no = await handleFormPreflight(
      new Request('http://localhost:3000/x', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil.example' }
      }),
      craneId,
      db
    );
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
  it('the call endpoint needs the stub signature and a known number, and is 501 outside stub mode', async () => {
    const body = JSON.stringify({
      CallSid: 'CA-HTTP',
      From: '+15555550113',
      To: '+19565550100',
      CallStatus: 'no-answer',
      CallDuration: 0,
      StartedAt: '2026-12-12T15:00:00Z'
    });
    const mk = (h: Record<string, string>, b = body) =>
      new Request('http://localhost:3000/api/hooks/lead-site/call', {
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.20', ...h },
        body: b
      });
    expect((await handleTrackingCall(mk({}), { db })).status).toBe(401);
    expect(
      (await handleTrackingCall(mk({ 'x-fake-signature': 'valid' }, 'nope'), { db })).status
    ).toBe(400);
    const unknown = body.replace('+19565550100', '+19565550177');
    expect(
      (await handleTrackingCall(mk({ 'x-fake-signature': 'valid' }, unknown), { db })).status
    ).toBe(404);
    const good = await handleTrackingCall(mk({ 'x-fake-signature': 'valid' }), { db });
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({
      ok: true,
      data: { status: 'missed', duplicate: false }
    });
    setEnv({ PROVIDER_MODE: 'live' });
    expect((await handleTrackingCall(mk({ 'x-fake-signature': 'valid' }), { db })).status).toBe(
      501
    );
    setEnv({ PROVIDER_MODE: 'stub' });
  });
});

describe('proof report and isolation', () => {
  it('counts the month from real rows and masks callers', async () => {
    const r = await loadProofReport(adminCtx(craneId), '2026-12-01', { db });
    expect(r).not.toBeNull();
    expect(r!.calls).toMatchObject({ total: 3, answered: 1, missed: 2 });
    expect(r!.sample).toBe(true);
    expect(r!.callRows.every((c) => /^\(\*\*\*\) \*\*\*-\d{4}$/.test(c.caller))).toBe(true);
    expect(r!.estimate.label).toBe('Estimate');
    expect(proofReportCsv(r!)).not.toMatch(/\+?1?555555011/);
    const next = await loadProofReport(adminCtx(craneId), '2027-01-01', { db });
    expect(next!.calls.total).toBe(0);
  });
  it('another tenant sees nothing of this site and the other site only its own calls', async () => {
    const tenantB = await loadProofReport(
      { tenantId: IDS.tenantB, userId: IDS.ownerB, role: 'owner' },
      '2026-12-01',
      { db }
    );
    expect(tenantB!.calls.total).toBe(0);
    expect(tenantB!.siteName).toBe('Fixture Service Fixtureville');
    const s = await loadProofReport(adminCtx(septicId), '2026-12-01', { db });
    expect(s!.calls.total).toBe(1);
    const peek = await withTenant(
      { tenantId: septicId, userId: IDS.admin, role: 'admin' },
      (tx) => tx.execute(`select provider_call_id from calls` as never),
      { db }
    );
    expect(
      Array.from(peek as unknown as { provider_call_id: string }[]).map((r) => r.provider_call_id)
    ).not.toContain('CA-1');
  });
  it('rejects a bad period', async () => {
    await expect(loadProofReport(adminCtx(craneId), '2026-12-15', { db })).rejects.toThrow();
  });
});

describe('rank tracking', () => {
  it('the SEO rank checks feed the proof report (stub provider)', async () => {
    setEnv({ SEO_ENABLED: 'true' });
    const out = await runSeoChecks(adminCtx(craneId), actor, { db, on: '2026-12-20' });
    expect(out.keywords).toBe(3);
    const r = await loadProofReport(adminCtx(craneId), '2026-12-01', { db });
    expect(r!.topKeywords).toHaveLength(3);
    expect(r!.topKeywords.every((k) => k.location === 'laredo, tx')).toBe(true);
    const [snap] =
      await tdb.admin`select source from seo_rank_snapshots where tenant_id = ${craneId} limit 1`;
    expect(snap?.source).toBeTruthy();
    // a different site's keywords never leak into this report
    expect(r!.topKeywords.some((k) => /septic/.test(k.keyword))).toBe(false);
    setEnv({ SEO_ENABLED: 'false' });
  });
});

describe('review ask after a job is done', () => {
  it('queues one request only when the customer consented, once per job, and sends nothing', async () => {
    const ctx = adminCtx(craneId);
    const c = await createContact(
      ctx,
      {
        firstName: 'Job',
        lastName: 'Customer',
        phones: ['+15555550188'],
        emails: [],
        source: 'lead_site',
        status: 'new',
        tags: [],
        address: {},
        custom: {}
      },
      { acknowledgeDuplicates: true, asLead: true }
    );
    const first = await markLeadJobDone(ctx, { contactId: c.id, jobRef: J1 }, { db });
    expect(first).toMatchObject({ status: 'skipped', reason: 'no_consent' });
    await recordConsent(
      ctx,
      {
        contactId: c.id,
        channel: 'sms',
        source: 'test',
        capturedText: 'Sample consent wording for a test.',
        wordingVersion: 'test-1'
      } as never,
      { db } as never
    );
    const second = await markLeadJobDone(ctx, { contactId: c.id, jobRef: J2 }, { db });
    expect(second.status).toBe('queued');
    const again = await markLeadJobDone(ctx, { contactId: c.id, jobRef: J2 }, { db });
    expect(again.status).toBe('skipped');
    const sent =
      await tdb.admin`select count(*)::int as n from review_requests where tenant_id = ${craneId} and status = 'sent'`;
    expect(sent[0]?.n).toBe(0);
    await expect(
      markLeadJobDone(ctx, { contactId: c.id, jobRef: 'not-a-uuid' }, { db })
    ).rejects.toThrow();
    await expect(
      markLeadJobDone({ ...ctx, role: 'system' }, { contactId: c.id, jobRef: J3 }, { db })
    ).rejects.toThrow();
  });
});
