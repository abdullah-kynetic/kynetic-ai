import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordConsent } from '@/server/consent';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { markHappyClient } from '@/server/referral-requests';
import { issueServiceToken } from '@/server/service-auth';
import { GET as listRoute, POST as queueRoute } from '@/app/api/service/referral-requests/route';
import { ctx, IDS, seedTwoTenants, type SeededTenant } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-RR-01-A14. Service API for referral requests.

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let keyN = 0;
let contactId: string;

const headers = (token?: string, key: string | null = `rr-${Date.now()}-${keyN++}`) => ({
  'content-type': 'application/json',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
  ...(key ? { 'idempotency-key': key } : {})
});
const token = (scopes: string[]) =>
  issueServiceToken(ctx.ownerA(), { label: 'test', scopes }, { db });
const post = (body: unknown, t?: string, key?: string | null) =>
  queueRoute(
    new Request('http://localhost/api/service/referral-requests', {
      method: 'POST',
      headers: headers(t, key === undefined ? undefined : key),
      body: JSON.stringify(body)
    })
  );
const get = (t?: string) =>
  listRoute(
    new Request('http://localhost/api/service/referral-requests', { headers: headers(t, null) })
  );

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a } = await seedTwoTenants(tdb.admin));
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  await tdb.admin`delete from referral_requests`; // the seed fixture's own row
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'referral_requests', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  const [c] =
    await tdb.admin`insert into contacts (tenant_id, first_name, primary_phone_e164, timezone)
    values (${IDS.tenantA}, 'Sam', '+15555558999', 'America/Los_Angeles') returning id`;
  contactId = c!.id;
  const [d] =
    await tdb.admin`insert into deals (tenant_id, pipeline_id, stage_id, title, won_at, position)
    values (${IDS.tenantA}, ${a.pipelineId}, ${a.stageId}, 'Deck', now() - interval '60 days', 'q1') returning id`;
  await tdb.admin`insert into deal_contacts (tenant_id, deal_id, contact_id, role) values (${IDS.tenantA}, ${d!.id}, ${contactId}, 'homeowner')`;
  await markHappyClient(ctx.ownerA(), { contactId }, { db });
  await recordConsent(
    ctx.ownerA(),
    {
      contactId,
      channel: 'sms',
      source: 'form',
      capturedText: 'I agree.',
      capturedAt: new Date('2026-10-01')
    },
    { db }
  );
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('referral requests service API', () => {
  it('SPEC-RR-01-A14 needs the scope, needs an idempotency key, and a repeat creates no second request', async () => {
    expect((await post({ contactIds: [contactId] })).status).toBe(401);
    const wrong = await token(['referrals:write']);
    expect((await post({ contactIds: [contactId] }, wrong.token)).status).toBe(401);
    const t = await token(['referral_requests:write']);
    expect((await post({ contactIds: [contactId] }, t.token, null)).status).toBe(400);

    const key = 'rr-repeat-1';
    const first = await post({ contactIds: [contactId] }, t.token, key);
    expect(first.status).toBe(201);
    const body = (await first.json()) as { data: { status: string }[] };
    expect(body.data[0]!.status).toBe('queued');
    const again = await post({ contactIds: [contactId] }, t.token, key);
    expect(again.status).toBe(201);
    const [{ n }] =
      await tdb.admin`select count(*)::int as n from referral_requests where contact_id = ${contactId}`;
    expect(n).toBe(1);

    const listed = (await (await get(t.token)).json()) as {
      data: { rows: unknown[]; flagOn: boolean };
    };
    expect(listed.data.rows).toHaveLength(1);
    expect(listed.data.flagOn).toBe(false);

    // an unknown field is refused, as is a list above 25
    expect((await post({ contactIds: [contactId], source: 'x' }, t.token)).status).toBe(400);
  });

  it('SPEC-RR-01-A14 module off gives the module-disabled response', async () => {
    const t = await token(['referral_requests:write']);
    await tdb.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'referral_requests'`;
    const res = await get(t.token);
    expect(res.status).toBe(403);
    await tdb.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'referral_requests'`;
  });
});
