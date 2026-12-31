import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import {
  GET as getSettings,
  PUT as putSettings
} from '@/app/api/service/recipes/[key]/settings/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let keyN = 0;
const params = (key: string) => ({ params: Promise.resolve({ key }) });
const url = (key: string) => `http://localhost/api/service/recipes/${key}/settings`;
const get = (key: string, token: string) =>
  getSettings(
    new Request(url(key), { headers: { authorization: `Bearer ${token}` } }),
    params(key)
  );
const put = (key: string, body: unknown, token: string) =>
  putSettings(
    new Request(url(key), {
      method: 'PUT',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'idempotency-key': `rs-key-${Date.now()}-${keyN++}`
      },
      body: JSON.stringify(body)
    }),
    params(key)
  );
const tok = async (owner: 'A' | 'B', scopes: string[]) =>
  (
    await issueServiceToken(
      owner === 'A' ? ctx.ownerA() : ctx.ownerB(),
      { label: 't', scopes },
      { db }
    )
  ).token;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled)
    values (${IDS.tenantA}, 'quote_followup', true) on conflict (tenant_id, module_key) do update set enabled = true`;
  db = createDb(tdb.app);
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('SPEC-4-S1-03 recipe settings', () => {
  it('SPEC-4-S1-03-A2: an unconfigured recipe is off and returns defaults; unknown recipe is 404', async () => {
    const t = await tok('A', ['settings:read']);
    const res = await get('quote_followup', t);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { data } = await res.json();
    expect(data).toMatchObject({
      key: 'quote_followup',
      enabled: false,
      settingsVersion: 1,
      settings: { followUpDays: 2, delayMinutes: 5, maxAttempts: 4 }
    });
    expect((await get('nope', t)).status).toBe(404);
  });

  it('SPEC-4-S1-03-A4: stale ifMatchVersion is 409; a good PUT bumps the version and writes an audit row', async () => {
    const w = await tok('A', ['automation:write', 'settings:read']);
    expect((await put('quote_followup', { ifMatchVersion: 5, settings: {} }, w)).status).toBe(409);
    const ok = await put('quote_followup', { ifMatchVersion: 1, settings: { followUpDays: 4 } }, w);
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.settingsVersion).toBe(2);
    const { data } = await (await get('quote_followup', w)).json();
    expect(data.settingsVersion).toBe(2);
    expect(data.settings.followUpDays).toBe(4);
    const [r] = await tdb.admin`select count(*)::int as n from audit_log
      where tenant_id = ${IDS.tenantA} and action = 'automation.settings_change'`;
    expect(r.n).toBe(1);
    expect((await put('quote_followup', { ifMatchVersion: 1, settings: {} }, w)).status).toBe(409);
  });

  it('SPEC-4-S1-03-A7: a template with a link or unknown merge field is rejected', async () => {
    const w = await tok('A', ['automation:write']);
    const bad = await put(
      'quote_followup',
      { ifMatchVersion: 2, settings: { messageTemplate: 'go to https://x.test' } },
      w
    );
    expect(bad.status).toBe(400);
    const unknown = await put(
      'quote_followup',
      { ifMatchVersion: 2, settings: { surprise: 1 } },
      w
    );
    expect(unknown.status).toBe(400);
  });

  it('SPEC-4-S1-03-A6: enabled needs the recipe turned on and the module on', async () => {
    const t = await tok('A', ['settings:read']);
    await tdb.admin`update automations set enabled = true where tenant_id = ${IDS.tenantA} and template_key = 'quote_followup'`;
    expect((await (await get('quote_followup', t)).json()).data.enabled).toBe(true);
    await tdb.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'quote_followup'`;
    expect((await (await get('quote_followup', t)).json()).data.enabled).toBe(false);
  });

  it('SPEC-4-S1-03-A3: invalid stored config gives enabled:false, invalid_config and no partial values', async () => {
    const t = await tok('A', ['settings:read']);
    await tdb.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'quote_followup'`;
    await tdb.admin`update automations set config = '{"followUpDays": 999, "delayMinutes": 7}'::jsonb
      where tenant_id = ${IDS.tenantA} and template_key = 'quote_followup'`;
    const { data } = await (await get('quote_followup', t)).json();
    expect(data).toMatchObject({ enabled: false, error: 'invalid_config' });
    expect(data.settings.delayMinutes).toBe(5);
  });

  it('SPEC-4-S1-03-A5: tenant B reads its own settings, never tenant A', async () => {
    const t = await tok('B', ['settings:read']);
    const { data } = await (await get('quote_followup', t)).json();
    expect(data).toMatchObject({ enabled: false, settingsVersion: 1 });
    expect(data.settings.followUpDays).toBe(2);
  });

  it('counsel-gated recipes stay off even when switched on', async () => {
    const t = await tok('A', ['settings:read']);
    await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'reactivation', true)
      on conflict (tenant_id, module_key) do update set enabled = true`;
    await tdb.admin`insert into automations (tenant_id, kind, template_key, name, enabled)
      values (${IDS.tenantA}, 'template', 'reactivation', 'Old-lead reactivation', true)
      on conflict (tenant_id, template_key) where kind = 'template' do update set enabled = true`;
    const { data } = await (await get('reactivation', t)).json();
    expect(data).toMatchObject({ enabled: false, needsCounsel: true });
  });
});
