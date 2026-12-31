import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import type { Actor } from '@/server/auth/permissions';
import type { RankGridProvider } from '@/server/adapters/rank-grid';
import {
  GBP_CHECKLIST_TEMPLATE,
  createSampleRankGridRun,
  ensureGbpChecklist,
  getRankGridOverview,
  importRankGridRun,
  runPaidRankGrid,
  setGbpItem,
  setRankGridBudget,
  type RankGridRunInput
} from '@/server/rank-grid';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-SEO addendum: rank grid and GBP checklist against a real database. Stub and fake providers only;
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
const owner: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner' },
  viewAs: null
} as unknown as Actor;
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
const counted = (ranks: (number | null)[] | 'throwAt3' = [], calls = { n: 0 }) => {
  const provider: RankGridProvider = {
    name: 'fake-paid',
    paid: true,
    async checkPoint() {
      calls.n += 1;
      if (ranks === 'throwAt3' && calls.n === 3) throw new Error('boom');
      return { rank: Array.isArray(ranks) ? (ranks[calls.n - 1] ?? 7) : 7 };
    }
  };
  return { provider, calls };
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

describe('rank grid flag and module gate', () => {
  it('with RANK_GRID_ENABLED off the overview says so and every write refuses; nothing is stored', async () => {
    await enable(IDS.tenantA, true);
    expect(await getRankGridOverview(ctx.ownerA(), {}, opts())).toEqual({ enabled: false });
    await expect(createSampleRankGridRun(adminCtx(), admin, grid(), opts())).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('RANK_GRID_ENABLED')
    });
    await expect(ensureGbpChecklist(adminCtx(), admin, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      importRankGridRun(adminCtx(), admin, { text: 'lat,lng,rank\n1,2,3', keyword: 'x' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const n =
      await tdb.admin`select (select count(*) from rank_grid_runs)::int as r, (select count(*) from gbp_checklist_items)::int as g`;
    expect(n[0]).toMatchObject({ r: 0, g: 0 });
  });

  it('with the flag on but the seo module off, reads and writes are MODULE_DISABLED', async () => {
    setFlags({ RANK_GRID_ENABLED: 'true' });
    await enable(IDS.tenantA, false);
    await expect(getRankGridOverview(ctx.ownerA(), {}, opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await expect(createSampleRankGridRun(adminCtx(), admin, grid(), opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await enable(IDS.tenantA, true);
    await enable(IDS.tenantB, true);
  });
});

describe('rank grid runs', () => {
  it('a sample run is stored with its settings, keyword, centre, date, source and a rank or null per point', async () => {
    const row = await createSampleRankGridRun(adminCtx(), admin, grid(), opts());
    expect(row).toMatchObject({
      keyword: 'Kitchen Remodeling',
      gridShape: 'hex',
      pointCount: 19,
      ranOn: '2026-12-10',
      source: 'sample',
      provider: 'stub',
      isSample: true,
      paidLookups: 0,
      centerLat: MCKINNEY.lat
    });
    expect(Number(row.radiusMiles)).toBe(3);
    const pts =
      await tdb.admin`select point_index, status, rank from rank_grid_points where run_id = ${row.id} order by point_index`;
    expect(pts).toHaveLength(19);
    for (const p of pts) expect((p.status === 'ranked') === (p.rank !== null)).toBe(true);
    const [again] =
      await tdb.admin`select count(*)::int as n from rank_grid_points where run_id = ${row.id}`;
    expect(again!.n).toBe(19);
  });

  it('the same sample twice gives the same ranks, and history keeps both runs for comparing', async () => {
    const a = await createSampleRankGridRun(
      adminCtx(),
      admin,
      grid({ ranOn: '2026-12-11' }),
      opts()
    );
    const a2 = await createSampleRankGridRun(
      adminCtx(),
      admin,
      grid({ ranOn: '2026-12-11' }),
      opts()
    );
    const b = await createSampleRankGridRun(
      adminCtx(),
      admin,
      grid({ ranOn: '2026-12-12', pointCount: 37 }),
      opts()
    );
    const ranks = async (id: string) =>
      (
        await tdb.admin`select rank from rank_grid_points where run_id = ${id} order by point_index`
      ).map((r) => r.rank);
    expect(await ranks(a.id)).toEqual(await ranks(a2.id));
    const o = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!o.enabled) throw new Error('enabled expected');
    expect(o.runs.map((r) => r.ranOn)).toEqual([
      '2026-12-12',
      '2026-12-11',
      '2026-12-11',
      '2026-12-10'
    ]);
    expect(o.selected?.id).toBe(b.id);
    expect(o.points).toHaveLength(37);
    expect(o.runs[0]!.stats.total).toBe(37);
    const picked = await getRankGridOverview(ctx.ownerA(), { runId: a.id }, opts());
    if (!picked.enabled) throw new Error('enabled expected');
    expect(picked.selected?.id).toBe(a.id);
    expect(picked.points).toHaveLength(19);
  });

  it('rejects an impossible grid and a future date', async () => {
    await expect(
      createSampleRankGridRun(adminCtx(), admin, grid({ pointCount: 20 }), opts())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      createSampleRankGridRun(adminCtx(), admin, grid({ radiusMiles: 0 }), opts())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      createSampleRankGridRun(adminCtx(), admin, grid({ ranOn: '2999-01-01' }), opts())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('a paid provider cannot be used for a sample run', async () => {
    await expect(
      createSampleRankGridRun(adminCtx(), admin, grid(), { db, provider: counted().provider })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('import stores a valid file as source import and rejects bad ones without writing', async () => {
    const csv = 'keyword,lat,lng,rank\nroofing,33.2,-96.6,2\n,33.21,-96.61,-\n,33.22,-96.62,12\n';
    const row = await importRankGridRun(
      adminCtx(),
      admin,
      { text: csv, ranOn: '2026-12-13' },
      opts()
    );
    expect(row).toMatchObject({
      source: 'import',
      isSample: false,
      gridShape: 'custom',
      pointCount: 3,
      keyword: 'roofing'
    });
    const stats =
      await tdb.admin`select status, rank from rank_grid_points where run_id = ${row.id} order by point_index`;
    expect(stats.map((s) => [s.status, s.rank])).toEqual([
      ['ranked', 2],
      ['not_found', null],
      ['ranked', 12]
    ]);
    const before = (await tdb.admin`select count(*)::int as n from rank_grid_runs`)[0]!.n;
    await expect(
      importRankGridRun(
        adminCtx(),
        admin,
        { text: 'lat,lng,rank\n33,-96,abc\n', keyword: 'x' },
        opts()
      )
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('Row 2')
    });
    await expect(
      importRankGridRun(adminCtx(), admin, { text: 'lat,lng,rank\n33,-96,3\n' }, opts())
    ).rejects.toMatchObject({ message: expect.stringContaining('keyword') });
    expect((await tdb.admin`select count(*)::int as n from rank_grid_runs`)[0]!.n).toBe(before);
  });

  it('a file that says SAMPLE DATA, or is ticked as sample, is stored and labelled as sample, never as a measurement', async () => {
    const named = await importRankGridRun(
      adminCtx(),
      admin,
      {
        text: 'keyword,business,lat,lng,rank\nroofing,Demo Co (SAMPLE DATA),33.2,-96.6,2\n',
        ranOn: '2026-12-13'
      },
      opts()
    );
    expect(named).toMatchObject({ source: 'sample', isSample: true, provider: 'file import' });
    const ticked = await importRankGridRun(
      adminCtx(),
      admin,
      {
        text: 'lat,lng,rank\n33.2,-96.6,2\n',
        keyword: 'siding',
        isSample: true,
        ranOn: '2026-12-13'
      },
      opts()
    );
    expect(ticked.isSample).toBe(true);
  });

  it('the overview marks sample and imported runs apart, and the owner sees no budget panel', async () => {
    const o = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!o.enabled) throw new Error('enabled expected');
    expect(o.runs.some((r) => r.isSample)).toBe(true);
    expect(o.runs.some((r) => r.source === 'import' && !r.isSample)).toBe(true);
    expect(o.budget).toBeNull();
  });
});

describe('paid rank lookups: off, then budgeted', () => {
  const paidOn = {
    RANK_GRID_PAID_PROVIDER_ENABLED: 'true',
    PROVIDER_MODE: 'live',
    RANK_GRID_DATAFORSEO_LOGIN: 'test-login',
    RANK_GRID_DATAFORSEO_PASSWORD: 'test-password'
  };
  const paidOff = { RANK_GRID_PAID_PROVIDER_ENABLED: 'false', PROVIDER_MODE: 'stub' };
  const runsBefore = async () =>
    (await tdb.admin`select count(*)::int as n from rank_grid_runs`)[0]!.n;

  it('with the provider flag off nothing is called and nothing is stored, even with a budget set', async () => {
    await setRankGridBudget(
      adminCtx(),
      admin,
      { paidEnabled: true, maxLookupsPerRun: 100, maxLookupsPerMonth: 1000 },
      opts()
    );
    const { provider, calls } = counted();
    const n = await runsBefore();
    await expect(
      runPaidRankGrid(adminCtx(), admin, grid(), { db, provider })
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('RANK_GRID_PAID_PROVIDER_ENABLED')
    });
    expect(calls.n).toBe(0);
    expect(await runsBefore()).toBe(n);
  });

  it('defaults are off and zero, so a flag alone does not allow a run', async () => {
    await setRankGridBudget(
      adminCtx(),
      admin,
      { paidEnabled: false, maxLookupsPerRun: 0, maxLookupsPerMonth: 0 },
      opts()
    );
    setFlags(paidOn);
    try {
      const { provider, calls } = counted();
      await expect(
        runPaidRankGrid(adminCtx(), admin, grid(), { db, provider })
      ).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('off for this client')
      });
      expect(calls.n).toBe(0);
      // tenant B never had a settings row: same refusal
      const b = counted();
      await expect(
        runPaidRankGrid(
          adminCtx(IDS.tenantB),
          { ...admin, viewAs: { tenantId: IDS.tenantB, write: true } },
          grid(),
          { db, provider: b.provider }
        )
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(b.calls.n).toBe(0);
    } finally {
      setFlags(paidOff);
    }
  });

  it('a run over the per-run limit stops before the first call and stores nothing', async () => {
    await setRankGridBudget(
      adminCtx(),
      admin,
      { paidEnabled: true, maxLookupsPerRun: 18, maxLookupsPerMonth: 1000 },
      opts()
    );
    setFlags(paidOn);
    try {
      const { provider, calls } = counted();
      const n = await runsBefore();
      await expect(
        runPaidRankGrid(adminCtx(), admin, grid(), { db, provider })
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: expect.stringContaining('limit per run is 18')
      });
      expect(calls.n).toBe(0);
      expect(await runsBefore()).toBe(n);
    } finally {
      setFlags(paidOff);
    }
  });

  it('a run within budget makes exactly one lookup per point, stores source paid, and uses up the month', async () => {
    await setRankGridBudget(
      adminCtx(),
      admin,
      { paidEnabled: true, maxLookupsPerRun: 19, maxLookupsPerMonth: 40 },
      opts()
    );
    setFlags(paidOn);
    try {
      const first = counted();
      const row = await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-12-14' }), {
        db,
        provider: first.provider
      });
      expect(first.calls.n).toBe(19);
      expect(row).toMatchObject({ source: 'paid', isSample: false, paidLookups: 19 });
      const second = counted();
      await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-12-15' }), {
        db,
        provider: second.provider
      });
      expect(second.calls.n).toBe(19);
      // 38 of 40 used: a third run would pass the month limit, so it stops before any call
      const third = counted();
      const n = await runsBefore();
      await expect(
        runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-12-16' }), {
          db,
          provider: third.provider
        })
      ).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('38 of 40') });
      expect(third.calls.n).toBe(0);
      expect(await runsBefore()).toBe(n);
      // a different month has its own allowance
      const nov = counted();
      await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-11-20' }), {
        db,
        provider: nov.provider
      });
      expect(nov.calls.n).toBe(19);
    } finally {
      setFlags(paidOff);
    }
  });

  it('a provider error part-way stops the run and keeps only what was paid for; the rest is marked not checked', async () => {
    await setRankGridBudget(
      adminCtx(),
      admin,
      { paidEnabled: true, maxLookupsPerRun: 19, maxLookupsPerMonth: 1000 },
      opts()
    );
    setFlags(paidOn);
    try {
      const { provider, calls } = counted('throwAt3');
      const row = await runPaidRankGrid(adminCtx(), admin, grid({ ranOn: '2026-12-17' }), {
        db,
        provider
      });
      expect(calls.n).toBe(3);
      expect(row.paidLookups).toBe(3);
      expect(row.note).toMatch(/Stopped at point 3 of 19/);
      const s =
        await tdb.admin`select status, count(*)::int as n from rank_grid_points where run_id = ${row.id} group by status order by status`;
      expect(s.map((r) => [r.status, r.n])).toEqual([
        ['incomplete', 17],
        ['ranked', 2]
      ]);
    } finally {
      setFlags(paidOff);
    }
  });

  it('owners cannot change the budget', async () => {
    await expect(
      setRankGridBudget(
        ctx.ownerA(),
        owner,
        { paidEnabled: true, maxLookupsPerRun: 5, maxLookupsPerMonth: 5 },
        opts()
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('GBP checklist', () => {
  it('has the seven items, created once, edits kept', async () => {
    expect((await ensureGbpChecklist(adminCtx(), admin, opts())).created).toBe(7);
    expect((await ensureGbpChecklist(adminCtx(), admin, opts())).created).toBe(0);
    const o = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!o.enabled) throw new Error('enabled expected');
    expect(o.gbp.map((g) => g.title)).toEqual(GBP_CHECKLIST_TEMPLATE.map((t) => t.title));
    expect(
      o.gbp.every((g) => g.status === 'todo' && g.checkedAt === null && g.checkedBy === null)
    ).toBe(true);
  });

  it('status changes record who checked and when; back to todo clears both; n/a is allowed; unknown status refused', async () => {
    const [first, second] = (
      (await getRankGridOverview(ctx.ownerA(), {}, opts())) as { gbp: { id: string }[] }
    ).gbp;
    const done = await setGbpItem(
      adminCtx(),
      admin,
      first!.id,
      { status: 'done', note: 'Linked to the kitchen page' },
      opts()
    );
    expect(done).toMatchObject({
      status: 'done',
      note: 'Linked to the kitchen page',
      checkedBy: IDS.admin
    });
    expect(done.checkedAt).not.toBeNull();
    expect((await setGbpItem(adminCtx(), admin, first!.id, { status: 'doing' }, opts())).note).toBe(
      'Linked to the kitchen page'
    );
    const na = await setGbpItem(
      adminCtx(),
      admin,
      second!.id,
      { status: 'n/a', note: 'Closes at 5 pm' },
      opts()
    );
    expect(na.status).toBe('n/a');
    const back = await setGbpItem(adminCtx(), admin, first!.id, { status: 'todo' }, opts());
    expect(back).toMatchObject({ checkedBy: null, checkedAt: null });
    await expect(
      setGbpItem(adminCtx(), admin, first!.id, { status: 'finished' as never }, opts())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      setGbpItem(
        adminCtx(),
        admin,
        '00000000-0000-4000-8000-00000000dead',
        { status: 'done' },
        opts()
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await setGbpItem(adminCtx(), admin, first!.id, { status: 'done' }, opts());
    const o = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!o.enabled) throw new Error('enabled expected');
    expect(o.gbp[0]).toMatchObject({ status: 'done', checkedByName: 'Grid Admin' });
    const [audited] =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'rank_grid.gbp_item_status' and entity_id = ${first!.id}`;
    expect(audited!.n).toBe(4);
  });

  it('owners and staff can read but not write', async () => {
    const o = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!o.enabled) throw new Error('enabled expected');
    await expect(
      setGbpItem(ctx.ownerA(), owner, o.gbp[2]!.id, { status: 'done' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      setGbpItem(ctx.staffA(), owner, o.gbp[2]!.id, { status: 'done' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(ensureGbpChecklist(ctx.ownerA(), owner, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      createSampleRankGridRun(ctx.ownerA(), owner, grid(), opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      importRankGridRun(ctx.ownerA(), owner, { text: 'lat,lng,rank\n1,2,3', keyword: 'x' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // a view-as session in read-only mode cannot write either
    await expect(
      setGbpItem({ ...adminCtx(), readOnly: true }, admin, o.gbp[2]!.id, { status: 'done' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('rank grid keeps each client apart and sends nothing', () => {
  it('tenant B sees none of tenant A rows in the four tables and cannot insert into A', async () => {
    await ensureGbpChecklist(
      adminCtx(IDS.tenantB),
      { ...admin, viewAs: { tenantId: IDS.tenantB, write: true } },
      opts()
    );
    for (const t of TABLES) {
      const rows = await tdb.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
        return tx.unsafe(`select tenant_id from ${t}`);
      });
      expect(
        rows.every((r) => r.tenant_id === IDS.tenantB),
        t
      ).toBe(true);
    }
    const b = await getRankGridOverview(ctx.ownerB(), {}, opts());
    if (!b.enabled) throw new Error('enabled expected');
    expect(b.runs).toHaveLength(0);
    expect(b.points).toHaveLength(0);
    const a = await getRankGridOverview(ctx.ownerA(), {}, opts());
    if (!a.enabled) throw new Error('enabled expected');
    const aRun = a.runs[0]!.id;
    const peek = await getRankGridOverview(ctx.ownerB(), { runId: aRun }, opts());
    if (!peek.enabled) throw new Error('enabled expected');
    expect(peek.selected).toBeNull();
    await expect(
      tdb.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
        return tx`insert into rank_grid_runs (tenant_id, keyword, grid_shape, point_count, radius_miles, center_lat, center_lng, ran_on, source, provider, is_sample) values (${IDS.tenantA}, 'sneaky', 'hex', 7, 3, 33, -96, '2026-12-01', 'sample', 'stub', true)`;
      })
    ).rejects.toThrow();
  });

  it('the database refuses a rank on a not-found point and a sample run that claims a paid source', async () => {
    const [run] =
      await tdb.admin`select id from rank_grid_runs where tenant_id = ${IDS.tenantA} limit 1`;
    await expect(
      tdb.admin`insert into rank_grid_points (tenant_id, run_id, point_index, lat, lng, status, rank) values (${IDS.tenantA}, ${run!.id}, 900, 33, -96, 'not_found', 4)`
    ).rejects.toThrow();
    await expect(
      tdb.admin`insert into rank_grid_runs (tenant_id, keyword, grid_shape, point_count, radius_miles, center_lat, center_lng, ran_on, source, provider, is_sample, paid_lookups) values (${IDS.tenantA}, 'k', 'hex', 7, 3, 33, -96, '2026-12-01', 'sample', 'stub', true, 5)`
    ).rejects.toThrow();
  });

  it('after a full cycle no row was added to any outbound or message table', async () => {
    expect(Object.keys(sendsBefore).length).toBeGreaterThan(0);
    expect(await sendCounts()).toEqual(sendsBefore);
  });
});
