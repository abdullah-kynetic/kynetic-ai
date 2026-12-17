import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { GET as listRoute } from '@/app/api/service/email/broadcasts/route';
import { GET as statsRoute } from '@/app/api/service/email/broadcasts/[id]/stats/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let tdb: TestDatabase;
let db: Db;
let bcastA: string;
let bcastB: string;
let token: string;

const auth = (t: string | null): Record<string, string> =>
  t ? { authorization: `Bearer ${t}` } : {};
const list = (t: string | null, query = '') =>
  listRoute(
    new Request(`http://localhost/api/service/email/broadcasts${query}`, { headers: auth(t) })
  );
const stats = (t: string | null, id: string) =>
  statsRoute(
    new Request(`http://localhost/api/service/email/broadcasts/${id}/stats`, { headers: auth(t) }),
    {
      params: Promise.resolve({ id })
    }
  );

// seedTwoTenants already gives each business one draft broadcast named 'Seed broadcast'.
const seededBroadcast = async (tenantId: string) =>
  (await tdb.admin`select id from email_broadcasts where tenant_id = ${tenantId}`)[0]!.id as string;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  await tdb.admin`delete from tenant_modules where module_key = 'email_marketing' and tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values
    (${IDS.tenantA}, 'email_marketing', true, ''), (${IDS.tenantB}, 'email_marketing', true, '')`;
  bcastA = await seededBroadcast(IDS.tenantA);
  bcastB = await seededBroadcast(IDS.tenantB);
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
  token = (
    await issueServiceToken(
      ctx.ownerA(),
      { label: 'broadcasts', scopes: ['email:broadcasts:read'] },
      { db }
    )
  ).token;
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('read-only broadcast routes for service tokens (SPEC-6-02 section 5)', () => {
  it("lists only this business's broadcasts with their counts, and filters by status", async () => {
    const res = await list(token);
    expect(res.status).toBe(200);
    const rows = (await res.json()).data as {
      id: string;
      name: string;
      status: string;
      counts: object;
    }[];
    expect(rows.map((r) => r.id)).toEqual([bcastA]);
    expect(rows[0]).toMatchObject({ name: 'Seed broadcast', status: 'draft' });
    expect(rows[0]!.counts).toBeTypeOf('object');
    const none = await list(token, '?status=sent');
    expect((await none.json()).data).toEqual([]);
    expect((await list(token, '?status=bogus')).status).toBe(400);
  });

  it("gives one broadcast's stats, and another business's broadcast is a 404", async () => {
    const res = await stats(token, bcastA);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ id: bcastA, name: 'Seed broadcast' });
    expect((await stats(token, bcastB)).status).toBe(404);
    expect((await stats(token, 'not-a-uuid')).status).toBe(404);
  });

  it('a token without the broadcasts scope is refused like no token, and the module must be on', async () => {
    expect((await list(null)).status).toBe(401);
    const other = (
      await issueServiceToken(ctx.ownerA(), { label: 'calls', scopes: ['calls:read'] }, { db })
    ).token;
    expect((await list(other)).status).toBe(401);
    await tdb.admin`update tenant_modules set enabled = false where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
    expect((await list(token)).status).not.toBe(200);
    expect((await stats(token, bcastA)).status).not.toBe(200);
    await tdb.admin`update tenant_modules set enabled = true where tenant_id = ${IDS.tenantA} and module_key = 'email_marketing'`;
  });
});
