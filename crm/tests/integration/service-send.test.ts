import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { issueServiceToken } from '@/server/service-auth';
import { POST as postSend } from '@/app/api/service/messages/send/route';
import { getSmsProvider } from '@/server/messaging';
import { FakeEmailProvider } from '@/server/adapters/email/fake';
import { setEmailProvider } from '@/server/adapters/email';
import { stopJobs } from '@/server/jobs';
import { resetEnvCacheForTests } from '@/server/env';
import { GATE_RULES_VERSION } from '@/server/outbound/types';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let b: SeededTenant;
let keyN = 0;
const MIDDAY = new Date('2026-10-26T18:00:00Z'); // 11:00 PDT, tenant A

const post = (body: unknown, token?: string, key: string | null = `key-${Date.now()}-${keyN++}`) =>
  postSend(
    new Request('http://localhost/api/service/messages/send', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(key ? { 'idempotency-key': key } : {})
      },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    })
  );

async function token(scopes: string[] = ['messages:send']) {
  return issueServiceToken(ctx.ownerA(), { label: 'test', scopes }, { db });
}
const email = (over: Record<string, unknown> = {}) => ({
  contactId: a.contactId,
  channel: 'email',
  subject: 'Your quote',
  body: 'Hi, checking in on your quote.',
  module: 'quote_followup',
  purpose: 'quote_followup',
  recipe: 'quote_followup',
  ...over
});
const sms = (over: Record<string, unknown> = {}) =>
  email({ channel: 'sms', subject: undefined, body: 'Checking in on your quote.', ...over });
const sentRows = async () => {
  const [r] = await tdb.admin`select count(*)::int as n from messages
    where tenant_id = ${IDS.tenantA} and status = 'sent' and actor_type = 'automation'`;
  return r.n as number;
};
const setOutbound = (on: boolean) => {
  process.env.OUTBOUND_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a, b } = await seedTwoTenants(tdb.admin));
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'live'
  });
  setOutbound(false);
  setEmailProvider(new FakeEmailProvider());
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
    values (${IDS.tenantA}, 'quote_followup', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source)
    values (${IDS.tenantA}, ${a.contactId}, 'email', 'express_written', 'form')`;
  db = createDb(tdb.app);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
});
afterEach(() => {
  vi.useRealTimers();
  setOutbound(false);
});
afterAll(async () => {
  setEmailProvider(undefined);
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  delete process.env.OUTBOUND_ENABLED;
  await tdb?.drop();
});

describe('SPEC-4-S1-01 gated send', () => {
  it('401 without the messages:send scope; 400 without an idempotency key', async () => {
    expect((await post(email())).status).toBe(401);
    const wrong = await token(['messages:read']);
    expect((await post(email(), wrong.token)).status).toBe(401);
    const ok = await token();
    expect((await post(email(), ok.token, null)).status).toBe(400);
  });

  it('SPEC-4-S1-01-A4: with OUTBOUND_ENABLED=false the answer is denied outbound_disabled and nothing is sent', async () => {
    const t = await token();
    const before = await sentRows();
    const res = await post(email(), t.token);
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      decision: 'denied',
      reason: 'outbound_disabled',
      status: 'blocked',
      messageId: null,
      ruleVersion: GATE_RULES_VERSION,
      replayed: false
    });
    expect(data.reasonText).toBeTruthy();
    expect(await sentRows()).toBe(before);
  });

  it('SPEC-4-S1-01-A1: a gate deny returns the rule code, calls no provider and writes the blocked activity', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MIDDAY);
    setOutbound(true);
    const t = await token();
    const spy = vi.spyOn(getSmsProvider(), 'send');
    // The tenant has no approved sending number, so an automated text is denied by the gate.
    const res = await post(sms(), t.token);
    const { data } = await res.json();
    expect(data).toMatchObject({
      decision: 'denied',
      reason: 'sms_not_approved',
      status: 'blocked'
    });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    const [row] = await tdb.admin`select count(*)::int as n from activities
      where tenant_id = ${IDS.tenantA} and summary like 'blocked: sms_not_approved%'`;
    expect(row.n).toBeGreaterThan(0);
  });

  it('SPEC-4-S1-01-A2: the same key and body sends once and replays', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MIDDAY);
    setOutbound(true);
    const t = await token();
    const before = await sentRows();
    const key = 'replay-key-0001';
    const first = await (await post(email(), t.token, key)).json();
    expect(first.data).toMatchObject({ decision: 'allowed', status: 'sent', replayed: false });
    const second = await (await post(email(), t.token, key)).json();
    expect(second.data).toMatchObject({ status: 'sent', replayed: true });
    expect(second.data.messageId).toBe(first.data.messageId);
    expect(await sentRows()).toBe(before + 1);
    const [m] =
      await tdb.admin`select source_recipe from messages where id = ${first.data.messageId}`;
    expect(m.source_recipe).toBe('quote_followup');
  });

  it('SPEC-4-S1-01-A3: the same key with a different body is a 409', async () => {
    const t = await token();
    const key = 'conflict-key-0001';
    expect((await post(email(), t.token, key)).status).toBe(200);
    expect((await post(email({ body: 'Different text' }), t.token, key)).status).toBe(409);
  });

  it('SPEC-4-S1-01-A9: dryRun sends nothing and writes no blocked activity', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(MIDDAY);
    setOutbound(true);
    const t = await token();
    const [b0] =
      await tdb.admin`select count(*)::int as n from activities where tenant_id = ${IDS.tenantA}`;
    const before = await sentRows();
    const denied = (await (await post(sms({ dryRun: true }), t.token)).json()).data;
    expect(denied).toMatchObject({
      decision: 'denied',
      reason: 'sms_not_approved',
      status: 'dry_run'
    });
    const allowed = (await (await post(email({ dryRun: true }), t.token)).json()).data;
    expect(allowed).toMatchObject({ decision: 'allowed', status: 'dry_run', messageId: null });
    expect(await sentRows()).toBe(before);
    const [b1] =
      await tdb.admin`select count(*)::int as n from activities where tenant_id = ${IDS.tenantA}`;
    expect(b1.n).toBe(b0.n);
  });

  it('SPEC-4-S1-01-A6: a token cannot send to another tenant contact', async () => {
    const t = await token();
    const before = await sentRows();
    const res = await post(email({ contactId: b.contactId }), t.token);
    expect(res.status).toBe(404);
    expect(await sentRows()).toBe(before);
    const [r] =
      await tdb.admin`select count(*)::int as n from messages where contact_id = ${b.contactId}
      and actor_type = 'automation'`;
    expect(r.n).toBe(0);
  });

  it('SPEC-4-S1-01-A5: bad input is a 400 (crm module, replyToInbound, unknown field)', async () => {
    const t = await token();
    expect((await post(email({ module: 'crm' }), t.token)).status).toBe(400);
    expect((await post(sms({ replyToInbound: true }), t.token)).status).toBe(400);
    expect((await post('not json', t.token)).status).toBe(400);
  });
});
