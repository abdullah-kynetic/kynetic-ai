import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { GET as bookingRoute } from '@/app/api/service/reports/booking/route';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-2-09: GET /api/service/reports/booking needs the reports:read scope and refuses bad ranges.

let tdb: TestDatabase;
let db: Db;

const token = (scopes: string[]) =>
  issueServiceToken(ctx.ownerA(), { label: 'booking-report', scopes }, { db });
const get = (query: string, t?: string) =>
  bookingRoute(
    new Request(`http://localhost/api/service/reports/booking${query}`, {
      headers: t ? { authorization: `Bearer ${t}` } : {}
    })
  );

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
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
});
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});

describe('SPEC-2-09 booking report route', () => {
  it('SPEC-2-09-A7 needs a token with reports:read', async () => {
    expect((await get('?from=2031-06-01&to=2031-06-30')).status).toBe(401);
    const other = await token(['notifications:read']);
    expect((await get('?from=2031-06-01&to=2031-06-30', other.token)).status).toBe(401);
    const reader = await token(['reports:read']);
    const ok = await get('?from=2031-06-01&to=2031-06-30&groupBy=week', reader.token);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.ok).toBe(true);
    expect(body.data).toMatchObject({ from: '2031-06-01', to: '2031-06-30', groupBy: 'week' });
    expect(body.data.timezone).toBe('America/Los_Angeles');
    expect(Array.isArray(body.data.rows)).toBe(true);
    const [audit] = await tdb.admin`select count(*)::int n from audit_log
      where tenant_id = ${IDS.tenantA} and action = 'service.read'
        and after->>'route' = 'GET /api/service/reports/booking'`;
    expect(audit!.n).toBe(1);
  });

  it('SPEC-2-09-A7 refuses a range over 366 days and other bad input with 400', async () => {
    const reader = await token(['reports:read']);
    expect((await get('?from=2028-01-01&to=2028-12-31', reader.token)).status).toBe(200);
    for (const q of [
      '?from=2030-01-01&to=2031-01-02',
      '?from=2031-06-30&to=2031-06-01',
      '?from=2031-02-30&to=2031-03-01',
      '?to=2031-06-30',
      '?from=2031-06-01&to=2031-06-30&groupBy=staff'
    ]) {
      const res = await get(q, reader.token);
      expect(res.status, q).toBe(400);
    }
  });
});
