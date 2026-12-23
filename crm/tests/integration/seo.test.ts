import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import type { Actor } from '@/server/auth/permissions';
import {
  addSeoKeyword,
  ensureSeoChecklist,
  generateSeoReport,
  getSeoOverview,
  removeSeoKeyword,
  reviewSeoReport,
  runSeoChecks,
  setSeoItemStatus,
  MAX_ACTIVE_KEYWORDS
} from '@/server/seo';
import { createTestDatabase, type TestDatabase } from '../helpers/db';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';

// SPEC-SEO. Full SEO tracking against a real database. Stub provider, nothing sent.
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
const SEO_TABLES = [
  'seo_checklist_items',
  'seo_keywords',
  'seo_rank_snapshots',
  'seo_citations',
  'seo_reports'
];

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

beforeAll(async () => {
  tdb = await createTestDatabase({});
  await seedTwoTenants(tdb.admin);
  await tdb.admin`insert into users (id, email, kynetic_role, email_verified) values
    (${IDS.admin}, 'seo-admin@example.test', 'admin', true) on conflict (id) do nothing`;
  Object.assign(process.env, {
    APP_BASE_URL: 'http://localhost:3000',
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-for-real-use',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false',
    SEO_ENABLED: 'false'
  });
  resetEnvCacheForTests();
  // The shared fixture puts one row in every tenant table; these tests start from an empty SEO state.
  for (const t of [...SEO_TABLES].reverse()) await tdb.admin.unsafe(`delete from ${t}`);
  db = createDb(tdb.app);
  sendsBefore = await sendCounts();
});
afterAll(async () => {
  await tdb?.drop();
});

describe('SPEC-SEO module gate', () => {
  it('SPEC-SEO-A1 seo is a catalog row; off means MODULE_DISABLED everywhere; data survives off and on', async () => {
    const [cat] = await tdb.admin`select module_key from module_catalog where module_key = 'seo'`;
    expect(cat?.module_key).toBe('seo');
    await expect(getSeoOverview(ctx.ownerA(), opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await expect(ensureSeoChecklist(adminCtx(), admin, opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await expect(addSeoKeyword(adminCtx(), admin, { keyword: 'x' }, opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await enable(IDS.tenantA, true);
    await enable(IDS.tenantB, true);
    await ensureSeoChecklist(adminCtx(), admin, opts());
    await enable(IDS.tenantA, false);
    await expect(getSeoOverview(ctx.ownerA(), opts())).rejects.toMatchObject({
      code: 'MODULE_DISABLED'
    });
    await enable(IDS.tenantA, true);
    expect((await getSeoOverview(ctx.ownerA(), opts())).checklist).toHaveLength(14);
  });
});

describe('SPEC-SEO checklist', () => {
  it('SPEC-SEO-A2 the template is created once and a second call adds nothing and keeps edits', async () => {
    const first = (await getSeoOverview(ctx.ownerA(), opts())).checklist;
    await setSeoItemStatus(
      adminCtx(),
      admin,
      first[0]!.id,
      { status: 'in_progress', notes: 'started' },
      opts()
    );
    expect((await ensureSeoChecklist(adminCtx(), admin, opts())).created).toBe(0);
    const again = (await getSeoOverview(ctx.ownerA(), opts())).checklist;
    expect(again).toHaveLength(14);
    expect(again[0]).toMatchObject({ status: 'in_progress', notes: 'started' });
  });

  it('SPEC-SEO-A3 done stamps done_at, other statuses clear it, unknown id is NOT_FOUND, change is audited', async () => {
    const item = (await getSeoOverview(ctx.ownerA(), opts())).checklist[1]!;
    const done = await setSeoItemStatus(adminCtx(), admin, item.id, { status: 'done' }, opts());
    expect(done.doneAt).not.toBeNull();
    const back = await setSeoItemStatus(
      adminCtx(),
      admin,
      item.id,
      { status: 'needs_attention' },
      opts()
    );
    expect(back.doneAt).toBeNull();
    await expect(
      setSeoItemStatus(
        adminCtx(),
        admin,
        '00000000-0000-4000-8000-00000000dead',
        { status: 'done' },
        opts()
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const rows =
      await tdb.admin`select count(*)::int as n from audit_log where action = 'seo.item_status' and entity_id = ${item.id}`;
    expect(rows[0]!.n).toBe(2);
  });
});

describe('SPEC-SEO keywords and checks', () => {
  it('SPEC-SEO-A4 keywords are unique ignoring case, capped at 25 active, and removal keeps snapshots', async () => {
    const a = await addSeoKeyword(
      adminCtx(),
      admin,
      { keyword: 'Kitchen Remodel', location: 'Austin' },
      opts()
    );
    const dup = await addSeoKeyword(
      adminCtx(),
      admin,
      { keyword: 'kitchen remodel', location: 'AUSTIN' },
      opts()
    );
    expect(dup.id).toBe(a.id);
    for (let i = 0; i < MAX_ACTIVE_KEYWORDS - 1; i++)
      await addSeoKeyword(adminCtx(), admin, { keyword: `filler ${i}` }, opts());
    await expect(
      addSeoKeyword(adminCtx(), admin, { keyword: 'one too many' }, opts())
    ).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    // snapshots survive removal
    await tdb.admin`insert into seo_rank_snapshots (tenant_id, keyword_id, captured_on, position, source) values (${IDS.tenantA}, ${a.id}, '2026-11-02', 20, 'stub')`;
    await removeSeoKeyword(adminCtx(), admin, a.id, opts());
    const left =
      await tdb.admin`select count(*)::int as n from seo_rank_snapshots where keyword_id = ${a.id}`;
    expect(left[0]!.n).toBe(1);
    expect((await getSeoOverview(ctx.ownerA(), opts())).keywords.some((k) => k.id === a.id)).toBe(
      false
    );
    await tdb.admin`delete from seo_rank_snapshots where keyword_id = ${a.id}`;
    await tdb.admin`delete from seo_keywords where tenant_id = ${IDS.tenantA} and keyword like 'filler %'`;
  });

  it('SPEC-SEO-A5 with SEO_ENABLED off, runSeoChecks refuses and writes nothing', async () => {
    await addSeoKeyword(
      adminCtx(),
      admin,
      { keyword: 'bathroom remodel', location: 'austin' },
      opts()
    );
    await expect(runSeoChecks(adminCtx(), admin, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringContaining('SEO_ENABLED')
    });
    const n =
      await tdb.admin`select (select count(*) from seo_rank_snapshots)::int as r, (select count(*) from seo_citations)::int as c`;
    expect(n[0]).toMatchObject({ r: 0, c: 0 });
  });

  it('SPEC-SEO-A6 with the flag on, one snapshot per active keyword and one citation per directory, same day adds none', async () => {
    process.env.SEO_ENABLED = 'true';
    resetEnvCacheForTests();
    try {
      const run1 = await runSeoChecks(adminCtx(), admin, { db, on: '2026-12-02' });
      expect(run1.keywords).toBe(1);
      await runSeoChecks(adminCtx(), admin, { db, on: '2026-12-02' });
      const n =
        await tdb.admin`select (select count(*) from seo_rank_snapshots)::int as r, (select count(*) from seo_citations)::int as c`;
      expect(n[0]).toMatchObject({ r: 1, c: run1.directories });
      // a later day adds a snapshot but citations stay one per directory
      await runSeoChecks(adminCtx(), admin, { db, on: '2026-12-20' });
      const m =
        await tdb.admin`select (select count(*) from seo_rank_snapshots)::int as r, (select count(*) from seo_citations)::int as c`;
      expect(m[0]).toMatchObject({ r: 2, c: run1.directories });
    } finally {
      process.env.SEO_ENABLED = 'false';
      resetEnvCacheForTests();
    }
  });
});

describe('SPEC-SEO monthly report', () => {
  it('SPEC-SEO-A8 the summary is computed from rows only and the report is a draft', async () => {
    const report = await generateSeoReport(adminCtx(), admin, '2026-12-01', opts());
    expect(report.status).toBe('draft');
    const s = report.summary as {
      checklist: { total: number; done: number };
      ranks: { keyword: string; first: number | null; last: number | null }[];
      citations: { total: number };
      highlights: string[];
      note: string;
    };
    expect(s.checklist.total).toBe(14);
    expect(s.ranks).toHaveLength(1);
    expect(s.citations.total).toBeGreaterThan(0);
    expect(s.highlights.length).toBeGreaterThan(0);
    expect(s.note).toMatch(/not guaranteed/);
    await expect(generateSeoReport(adminCtx(), admin, '2026-12-15', opts())).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });

  it('SPEC-SEO-A9 regenerating a draft replaces it and a reviewed report is never overwritten', async () => {
    const a = await generateSeoReport(adminCtx(), admin, '2026-12-01', opts());
    const b = await generateSeoReport(adminCtx(), admin, '2026-12-01', opts());
    expect(b.id).toBe(a.id);
    const rows =
      await tdb.admin`select count(*)::int as n from seo_reports where tenant_id = ${IDS.tenantA}`;
    expect(rows[0]!.n).toBe(1);
    await reviewSeoReport(adminCtx(), admin, a.id, opts());
    await expect(generateSeoReport(adminCtx(), admin, '2026-12-01', opts())).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    const [row] = await tdb.admin`select status, reviewed_by from seo_reports where id = ${a.id}`;
    expect(row).toMatchObject({ status: 'reviewed', reviewed_by: IDS.admin });
  });
});

describe('SPEC-SEO who can write and what stays inside the tenant', () => {
  it('SPEC-SEO-A10 owners and staff cannot write; only an admin can review', async () => {
    const item = (await getSeoOverview(ctx.ownerA(), opts())).checklist[2]!;
    await expect(
      setSeoItemStatus(ctx.ownerA(), owner, item.id, { status: 'done' }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(ensureSeoChecklist(ctx.ownerA(), owner, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      addSeoKeyword(ctx.ownerA(), owner, { keyword: 'x' }, opts())
    ).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    const report = (await getSeoOverview(ctx.ownerA(), opts())).reports[0]!;
    await expect(reviewSeoReport(ctx.ownerA(), owner, report.id, opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      generateSeoReport(ctx.staffA(), owner, '2026-11-01', opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('SPEC-SEO-A11 tenant B sees none of tenant A rows in any of the five tables and cannot insert into A', async () => {
    await ensureSeoChecklist(adminCtx(IDS.tenantB), admin, opts());
    for (const t of SEO_TABLES) {
      const rows = await tdb.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
        return tx.unsafe(`select tenant_id from ${t}`);
      });
      expect(
        rows.every((r) => r.tenant_id === IDS.tenantB),
        t
      ).toBe(true);
    }
    const overviewB = await getSeoOverview(ctx.ownerB(), opts());
    expect(overviewB.keywords).toHaveLength(0);
    expect(overviewB.reports).toHaveLength(0);
    await expect(
      tdb.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
        return tx`insert into seo_keywords (tenant_id, keyword) values (${IDS.tenantA}, 'sneaky')`;
      })
    ).rejects.toThrow();
  });
});

describe('SPEC-SEO sends nothing', () => {
  it('SPEC-SEO-A12 after a full cycle no row was added to any outbound or message table', async () => {
    expect(Object.keys(sendsBefore).length).toBeGreaterThan(0);
    expect(await sendCounts()).toEqual(sendsBefore);
  });
});
