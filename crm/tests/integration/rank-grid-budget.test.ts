import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import type { Actor } from '@/server/auth/permissions';
import { DataForSeoRankGridProvider, type RankGridProvider } from '@/server/adapters/rank-grid';
import {
  importRankGridRun,
  runPaidRankGrid,
  setRankGridBudget,
  type RankGridRunInput
} from '@/server/rank-grid';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { IDS, seedTwoTenants } from '../helpers/fixtures';

// KOS-118: import and paid-run budget/failure gaps against a disposable local database. Original header: rank grid and GBP checklist against a real database. Stub and fake providers only;
// no network, nothing sent.
let tdb: TestDatabase;
let db: Db;
const opts = () => ({ db });
const admin: Actor = {
  userId: IDS.admin,
  kyneticRole: 'admin',
  membership: null,
  viewAs: { tenantId: IDS.tenantA, write: true }
};
const adminCtx = (tenantId: string = IDS.tenantA) => ({
  tenantId,
  userId: IDS.admin,
  role: 'admin' as const
});
const TABLES = ['rank_grid_settings', 'rank_grid_runs', 'rank_grid_points', 'gbp_checklist_items'];
const MCKINNEY = { lat: 33.1972, lng: -96.6398 };
const grid = (o: Partial<RankGridRunInput> = {}): RankGridRunInput => ({
  keyword: 'Kitchen Remodeling',
  businessName: 'Sample Remodeling',
  shape: 'hex',
  pointCount: 19,
  radiusMiles: 3,
  center: MCKINNEY,
  ranOn: '2026-12-10',
  ...o
});
const SEND_TABLES_SQL = `select table_name from information_schema.tables
  where table_schema = 'public' and (table_name like 'outbound%' or table_name in ('messages', 'held_sends', 'email_sends'))`;
const sendCounts = async () => {
  const out: Record<string, number> = {};
  for (const { table_name } of await tdb.admin.unsafe(SEND_TABLES_SQL))
    out[table_name] = (
      await tdb.admin.unsafe(`select count(*)::int as n from ${table_name}`)
    )[0]!.n;
  return out;
};
let sendsBefore: Record<string, number> = {};
const enable = (tenant: string, on: boolean) =>
  on
    ? tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${tenant}, 'seo', true, '')
        on conflict (tenant_id, module_key) do update set enabled = true`
    : tdb.admin`update tenant_modules set enabled = false where tenant_id = ${tenant} and module_key = 'seo'`;
const setFlags = (flags: Record<string, string>) => {
  Object.assign(process.env, flags);
  resetEnvCacheForTests();
};

beforeAll(async () => {
  tdb = await createTestDatabase({});
  await seedTwoTenants(tdb.admin);
  await tdb.admin`insert into users (id, email, kynetic_role, email_verified) values
    (${IDS.admin}, 'grid-admin@example.test', 'admin', true) on conflict (id) do nothing`;
  await tdb.admin`update users set name = 'Grid Admin' where id = ${IDS.admin}`;
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-for-real-use',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false',
    RANK_GRID_ENABLED: 'false',
    RANK_GRID_PAID_PROVIDER_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  for (const t of TABLES.toReversed()) await tdb.admin.unsafe(`delete from ${t}`);
  db = createDb(tdb.app);
  sendsBefore = await sendCounts();
});
afterAll(async () => {
  await tdb?.drop();
});

const paidOn = {
  RANK_GRID_ENABLED: 'true',
  RANK_GRID_PAID_PROVIDER_ENABLED: 'true',
  PROVIDER_MODE: 'live',
  RANK_GRID_DATAFORSEO_LOGIN: 'test-login',
  RANK_GRID_DATAFORSEO_PASSWORD: 'test-password'
};
const flagsOff = {
  RANK_GRID_ENABLED: 'false',
  RANK_GRID_PAID_PROVIDER_ENABLED: 'false',
  PROVIDER_MODE: 'stub'
};
const n = async (table: string) =>
  (await tdb.admin.unsafe(`select count(*)::int as n from ${table}`))[0]!.n as number;
const realFetch = globalThis.fetch;

describe('KOS-118 import and paid-run gaps (real local database, fake providers)', () => {
  it('an import with one valid and one invalid point reports the invalid row and writes nothing', async () => {
    setFlags({ ...paidOn, RANK_GRID_PAID_PROVIDER_ENABLED: 'false' });
    await enable(IDS.tenantA, true);
    const runs = await n('rank_grid_runs');
    const pts = await n('rank_grid_points');
    await expect(
      importRankGridRun(
        adminCtx(),
        admin,
        {
          text: 'lat,lng,rank\n33.20,-96.64,3\n33.21,-96.65,banana\n',
          keyword: 'kitchen'
        },
        opts()
      )
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('Row 3')
    });
    expect(await n('rank_grid_runs')).toBe(runs);
    expect(await n('rank_grid_points')).toBe(pts);
    setFlags(flagsOff);
  });

  it('a fake paid run that fails part-way stops, marks remaining points incomplete, and the month counts only the lookups made', async () => {
    setFlags(paidOn);
    try {
      await setRankGridBudget(
        adminCtx(),
        admin,
        { paidEnabled: true, maxLookupsPerRun: 19, maxLookupsPerMonth: 25 },
        opts()
      );
      const calls = { n: 0 };
      const provider: RankGridProvider = {
        name: 'fake-paid',
        paid: true,
        async checkPoint() {
          calls.n += 1;
          if (calls.n === 4) throw new Error('boom');
          return { rank: 3 };
        }
      };
      const row = await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-10-05' }), {
        db,
        provider
      });
      expect(calls.n).toBe(4);
      expect(row.paidLookups).toBe(4);
      const s =
        await tdb.admin`select status, count(*)::int as c from rank_grid_points where run_id = ${row.id} group by status order by status`;
      expect(s.map((r) => [r.status, r.c])).toEqual([
        ['incomplete', 16],
        ['ranked', 3]
      ]);
      const [u] =
        await tdb.admin`select coalesce(sum(paid_lookups), 0)::int as used from rank_grid_runs where ran_on >= '2026-10-01' and ran_on < '2026-11-01'`;
      expect(u!.used).toBe(4);
    } finally {
      setFlags(flagsOff);
    }
  });

  it('a DataForSEO provider with a fake fetch that answers 500 stops at point 1; no real network is used', async () => {
    setFlags(paidOn);
    const guard = (() => {
      throw new Error('UNMOCKED NETWORK CALL');
    }) as unknown as typeof fetch;
    globalThis.fetch = guard;
    try {
      await setRankGridBudget(
        adminCtx(),
        admin,
        { paidEnabled: true, maxLookupsPerRun: 19, maxLookupsPerMonth: 1000 },
        opts()
      );
      const fake = vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({})
      }));
      const provider = new DataForSeoRankGridProvider({ login: 'l', password: 'p' }, fake);
      const row = await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-09-05' }), {
        db,
        provider
      });
      expect(fake).toHaveBeenCalledTimes(1);
      expect(row.paidLookups).toBe(1);
      expect(row.note).toMatch(/Stopped at point 1 of 19/);
      const [c] =
        await tdb.admin`select count(*)::int as c from rank_grid_points where run_id = ${row.id} and status = 'incomplete'`;
      expect(c!.c).toBe(19);
    } finally {
      globalThis.fetch = realFetch;
      setFlags(flagsOff);
    }
  });

  it('two runs started at once cannot both spend the same last budget (settings row is locked)', async () => {
    setFlags(paidOn);
    try {
      await setRankGridBudget(
        adminCtx(),
        admin,
        { paidEnabled: true, maxLookupsPerRun: 19, maxLookupsPerMonth: 19 },
        opts()
      );
      const mk = () => {
        const calls = { n: 0 };
        const provider: RankGridProvider = {
          name: 'fake-paid',
          paid: true,
          async checkPoint() {
            calls.n += 1;
            return { rank: 5 };
          }
        };
        return { calls, provider };
      };
      const a = mk();
      const b = mk();
      const results = await Promise.allSettled([
        runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-08-05' }), {
          db,
          provider: a.provider
        }),
        runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-08-06' }), {
          db,
          provider: b.provider
        })
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(a.calls.n + b.calls.n).toBe(19);
    } finally {
      setFlags(flagsOff);
    }
  });

  it('no row was added to any send table', async () => {
    expect(await sendCounts()).toEqual(sendsBefore);
  });
});
