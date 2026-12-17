import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), viewAs: vi.fn() }));
vi.mock('@/server/admin', async (load) => ({
  ...(await load<typeof import('@/server/admin')>()),
  decideAdminAccess: mocks.access
}));
vi.mock('@/app/admin/view-as-guard', () => ({ isViewingAs: mocks.viewAs }));

import { sql } from 'drizzle-orm';
import type { StorageAdapter } from '@/server/adapters/storage';
import { GET as costRoute } from '@/app/api/admin/platform/cost/route';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { costCsv, costMonthStart, costReport, listScaleRuns } from '@/server/platform';
import { cleanupScaleTenants, recordScaleRun } from '@/server/platform/scale-run';
import { listScaleTenants, seedScaleTenants } from '@/server/platform/scale-seed';
import { withSystem, withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-10 sections 3, 4, 5 and 12: the per-client cost report, the run log and the synthetic cleanup.
// Runs only against this throwaway test database.
const SLOW = 120_000;
let t: TestDatabase;
let db: Db;
let workerDb: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const va = { userId: IDS.va, role: 'va' as const };

beforeAll(async () => {
  t = await createTestDatabase({ jobs: true });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
  workerDb = createDb(t.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: t.urls.app,
    DATABASE_URL_WORKER: t.urls.worker,
    DATABASE_URL_AUTH: t.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real',
    TENANT_DELETE_ENABLED: 'false'
  });
  resetEnvCacheForTests();
}, SLOW);
afterAll(async () => {
  await stopJobs();
  await t?.drop();
});
beforeEach(async () => {
  await t.admin`delete from usage_daily`;
  await t.admin`delete from tenant_size_snapshots`;
  await t.admin`delete from rate_limits`;
});

type Usage = {
  day: string;
  calls?: number;
  secs?: number;
  callCents?: number;
  sms?: number;
  emails?: number;
  msgCents?: number;
  llm?: number;
  unknown?: boolean;
};
async function usage(tenantId: string, u: Usage) {
  await t.admin`insert into usage_daily (tenant_id, day, call_count, call_seconds, call_cost_cents, sms_count,
      email_count, message_cost_cents, llm_cost_micros, cost_unknown)
    values (${tenantId}, ${u.day}, ${u.calls ?? 0}, ${u.secs ?? 0}, ${u.callCents ?? 0}, ${u.sms ?? 0},
      ${u.emails ?? 0}, ${u.msgCents ?? 0}, ${u.llm ?? 0}, ${u.unknown ?? false})`;
}
async function snapshot(tenantId: string, takenAt: string, bytes: number, storage: number) {
  await t.admin`insert into tenant_size_snapshots (tenant_id, taken_at, table_name, row_count, approx_bytes, storage_bytes)
    values (${tenantId}, ${takenAt}, '_total', 10, ${bytes}, ${storage})`;
}
/** The database's own error text, under the query wrapper. */
async function dbError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return `${err.message ?? ''} ${err.cause?.message ?? ''}`;
  }
  return 'no error';
}
const call = (path: string) =>
  costRoute(new Request(`https://portal.kyneticai.com${path}`), {
    params: Promise.resolve({})
  });

const row = (rows: Awaited<ReturnType<typeof costReport>>['rows'], id: string) =>
  rows.find((r) => r.tenantId === id)!;

describe('SPEC-7-10 cost report', () => {
  it('SPEC-7-10-A7: sums usage, AI spend and storage per client exactly for a seeded month', async () => {
    await usage(IDS.tenantA, {
      day: '2026-11-01',
      calls: 3,
      secs: 300,
      callCents: 45,
      sms: 10,
      emails: 4,
      msgCents: 12,
      llm: 1_250_000
    });
    await usage(IDS.tenantA, {
      day: '2026-11-15',
      calls: 2,
      secs: 90,
      callCents: 30,
      sms: 5,
      emails: 1,
      msgCents: 6,
      llm: 5_001
    });
    await usage(IDS.tenantB, { day: '2026-11-20', calls: 1, secs: 60, callCents: 15 });
    await snapshot(IDS.tenantA, '2026-11-10T03:00:00Z', 1_000, 50);
    await snapshot(IDS.tenantA, '2026-11-28T03:00:00Z', 2_048, 4_096);
    await snapshot(IDS.tenantB, '2026-11-28T03:00:00Z', 512, 0);

    const report = await costReport(admin, '2026-11', { db });
    expect(report.month).toBe('2026-11');
    const a = row(report.rows, IDS.tenantA);
    expect(a).toMatchObject({
      usageDays: 2,
      callCount: 5,
      callMinutes: 6.5,
      callCostCents: 75,
      smsCount: 15,
      emailCount: 5,
      messageCostCents: 18,
      // 1,255,001 micros is 125.5001 cents, rounded up.
      aiCostCents: 126,
      costUnknown: false,
      // 75 + 18 + 126, with the AI part rounded up in SQL the same way.
      totalCostCents: 219,
      // The latest size snapshot of the month.
      dbBytes: 2_048,
      storageBytes: 4_096,
      sizeTakenAt: '2026-11-28T03:00:00.000Z'
    });
    const b = row(report.rows, IDS.tenantB);
    expect(b).toMatchObject({
      callCount: 1,
      callCostCents: 15,
      messageCostCents: 0,
      aiCostCents: 0,
      totalCostCents: 15,
      dbBytes: 512,
      storageBytes: 0
    });

    // The VA role reads it too; the CSV carries the same numbers.
    const viaVa = await costReport(va, '2026-11', { db });
    expect(row(viaVa.rows, IDS.tenantA).totalCostCents).toBe(219);
    const csv = costCsv(report.rows);
    expect(csv.split('\n')[0]).toContain('total_cost_cents');
    expect(csv).toContain('"5","6.5","75","15","5","18","126","219"');
  });

  it('SPEC-7-10-A8: a missing source gives unknown, never zero', async () => {
    // Tenant A: usage marked cost_unknown on one day. Tenant B: no usage rows and no snapshot.
    await usage(IDS.tenantA, { day: '2026-10-03', calls: 2, callCents: 20, msgCents: 5 });
    await usage(IDS.tenantA, { day: '2026-10-04', calls: 1, unknown: true });
    const report = await costReport(admin, '2026-10', { db });
    const a = row(report.rows, IDS.tenantA);
    expect(a.callCount).toBe(3);
    expect(a.costUnknown).toBe(true);
    expect(a.callCostCents).toBeNull();
    expect(a.messageCostCents).toBeNull();
    expect(a.aiCostCents).toBeNull();
    expect(a.totalCostCents).toBeNull();
    expect(a.dbBytes).toBeNull();
    expect(a.storageBytes).toBeNull();

    const b = row(report.rows, IDS.tenantB);
    expect(b).toMatchObject({
      usageDays: 0,
      callCount: null,
      callCostCents: null,
      smsCount: null,
      aiCostCents: null,
      totalCostCents: null,
      costUnknown: true,
      dbBytes: null,
      storageBytes: null
    });
    const csv = costCsv([b]);
    expect(csv.split('\n')[1]).toContain('"unknown","unknown","unknown"');
    expect(csv.split('\n')[1]).not.toContain('"0"');
  });

  it('SPEC-7-10-A9: rows on either side of a month boundary fall in the right month', async () => {
    await usage(IDS.tenantA, { day: '2026-11-30', calls: 7, callCents: 70 });
    await usage(IDS.tenantA, { day: '2026-12-01', calls: 1, callCents: 10 });
    await snapshot(IDS.tenantA, '2026-11-30T23:59:59Z', 900, 9);
    await snapshot(IDS.tenantA, '2026-12-01T00:00:00Z', 1_100, 11);

    // A frozen clock one second into December reads December by default.
    const frozen = new Date('2026-12-01T00:00:01Z');
    expect(costMonthStart(undefined, frozen)).toBe('2026-12-01');
    expect(costMonthStart(undefined, new Date('2026-11-30T23:59:59Z'))).toBe('2026-11-01');
    const dec = await costReport(admin, undefined, { db, now: frozen });
    expect(dec.month).toBe('2026-12');
    expect(row(dec.rows, IDS.tenantA)).toMatchObject({
      callCount: 1,
      callCostCents: 10,
      dbBytes: 1_100
    });
    const nov = await costReport(admin, '2026-11', { db });
    expect(row(nov.rows, IDS.tenantA)).toMatchObject({
      callCount: 7,
      callCostCents: 70,
      dbBytes: 900
    });
    // Leap-year February and the year end.
    await usage(IDS.tenantB, { day: '2028-02-29', calls: 2, callCents: 4 });
    await usage(IDS.tenantB, { day: '2028-12-31', calls: 3, callCents: 6 });
    expect(row((await costReport(admin, '2028-02', { db })).rows, IDS.tenantB).callCount).toBe(2);
    expect(
      row((await costReport(admin, '2028-03', { db })).rows, IDS.tenantB).callCount
    ).toBeNull();
    expect(row((await costReport(admin, '2028-12', { db })).rows, IDS.tenantB).callCount).toBe(3);
    for (const bad of ['2026-13', '2026-1', '26-11', 'november'])
      await expect(costReport(admin, bad, { db })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
  });

  it(
    'SPEC-7-10-A10: synthetic clients are fully deleted at the end of a run (rows zero, prefix empty)',
    async () => {
      const { tenants } = await seedScaleTenants(t.admin, { tenants: 2, contactsPerTenant: 5 });
      const ids = tenants.map((x) => x.id);
      await usage(ids[0]!, { day: '2026-12-02', calls: 1 });
      await snapshot(ids[0]!, '2026-12-02T03:00:00Z', 10, 1);
      const keys = new Set([
        `${ids[0]}/attachments/a.pdf`,
        `${ids[1]}/exports/b.zip`,
        `${IDS.tenantA}/attachments/keep.pdf`
      ]);
      const storage = {
        async put(key: string) {
          keys.add(key);
        },
        async get() {
          return null;
        },
        async remove(key: string) {
          keys.delete(key);
        },
        async signedGetUrl(key: string) {
          return `https://example.test/${key}`;
        },
        async list(prefix: string) {
          return [...keys]
            .filter((k) => k.startsWith(prefix))
            .map((key) => ({ key, lastModified: new Date(), size: 1 }));
        }
      } as unknown as StorageAdapter;

      // TENANT_DELETE_ENABLED is off: a synthetic request is not held by it, a real one is.
      const result = await cleanupScaleTenants(tenants, { workerDb, storage });
      expect(result).toEqual({ deleted: 2, failed: [] });

      const tables = await t.admin<{ relname: string }[]>`
        select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
           and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id'
             and not a.attisdropped)`;
      const left: Record<string, number> = {};
      for (const { relname } of tables) {
        if (relname === 'audit_log' || relname === 'tenant_deletion_requests') continue;
        const [r] = await t.admin.unsafe(
          `select count(*)::int as n from "${relname}" where tenant_id = any($1::uuid[])`,
          [ids]
        );
        if (Number(r!.n) > 0) left[relname] = Number(r!.n);
      }
      expect(left).toEqual({});
      expect(await t.admin`select 1 from tenants where id = any(${ids}::uuid[])`).toHaveLength(0);
      expect([...keys]).toEqual([`${IDS.tenantA}/attachments/keep.pdf`]);
      expect(await listScaleTenants(t.admin)).toEqual([]);
      const requests = await t.admin<
        { status: string; synthetic: boolean; requested_by: string | null }[]
      >`
        select status, synthetic, requested_by from tenant_deletion_requests where tenant_id = any(${ids}::uuid[])`;
      expect(requests).toHaveLength(2);
      for (const r of requests)
        expect(r).toEqual({ status: 'done', synthetic: true, requested_by: null });

      // Only a loadtest- client named "(synthetic)" can be opened this way, and only by the system role.
      const open = (tenantId: string) =>
        withSystem(
          (tx) => tx.execute(sql`select platform_open_synthetic_deletion(${tenantId}::uuid)`),
          {
            db: workerDb
          }
        );
      expect(await dbError(open(IDS.tenantA))).toMatch(/NOT_SYNTHETIC/);
      await t.admin`update tenants set slug = 'loadtest-998', name = 'Kynetic Restoration (Demo)' where id = ${IDS.tenantB}`;
      expect(await dbError(open(IDS.tenantB))).toMatch(/NOT_SYNTHETIC/);
      await t.admin`update tenants set name = 'AA Auto Body (synthetic)' where id = ${IDS.tenantB}`;
      expect(await dbError(open(IDS.tenantB))).toMatch(/PROTECTED/);
      await expect(
        withTenant(
          { tenantId: IDS.tenantB, role: 'owner' },
          (tx) => tx.execute(sql`select platform_open_synthetic_deletion(${IDS.tenantB}::uuid)`),
          { db }
        )
      ).rejects.toThrow();
      // A real request still needs the person, the backup and the export.
      await expect(
        t.admin`insert into tenant_deletion_requests (tenant_id, tenant_slug, tenant_name,
            recordings_waiver_noted_at, recordings_waiver_note, synthetic)
          values (${IDS.tenantA}, 'a', 'A', now(), 'Owner confirmed by email that recordings are not needed.', false)`
      ).rejects.toThrow(/real_needs_evidence/);
      await t.admin`update tenants set slug = 'tenant-b', name = 'Tenant B' where id = ${IDS.tenantB}`;
    },
    SLOW
  );

  it('SPEC-7-10-A13: the report endpoint is staff only and audited; a client user gets 403', async () => {
    await usage(IDS.tenantA, { day: '2026-11-02', calls: 1, callCents: 3 });
    mocks.viewAs.mockResolvedValue(false);

    // A client user, a signed-out visitor and a staff member without the second factor get 403.
    for (const access of [{ kind: 'forbidden' }, { kind: 'sign_in' }, { kind: 'second_factor' }]) {
      mocks.access.mockResolvedValue(access);
      const res = await call('/api/admin/platform/cost?month=2026-11');
      expect(res.status).toBe(403);
      expect(JSON.stringify(await res.json())).not.toContain(IDS.tenantA);
    }
    // A view-as session gets 403 too.
    mocks.access.mockResolvedValue({ kind: 'ok', role: 'admin', user: { id: IDS.admin } });
    mocks.viewAs.mockResolvedValue(true);
    expect((await call('/api/admin/platform/cost?month=2026-11')).status).toBe(403);
    mocks.viewAs.mockResolvedValue(false);

    const before = await t.admin<{ n: number }[]>`
      select count(*)::int as n from audit_log where action = 'platform.cost_read'`;
    const ok = await call('/api/admin/platform/cost?month=2026-11');
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { data: { month: string; rows: { tenantId: string }[] } };
    expect(body.data.month).toBe('2026-11');
    expect(body.data.rows.map((r) => r.tenantId)).toContain(IDS.tenantA);
    const csv = await call('/api/admin/platform/cost?month=2026-11&format=csv');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    const audits = await t.admin<{ actor_user_id: string; entity_id: string }[]>`
      select actor_user_id, entity_id from audit_log where action = 'platform.cost_read'
       order by created_at desc`;
    expect(audits.length - before[0]!.n).toBe(2);
    expect(audits[0]).toEqual({ actor_user_id: IDS.admin, entity_id: '2026-11' });
    expect((await call('/api/admin/platform/cost?month=2026-13')).status).toBe(400);

    // The SQL function itself refuses a client context, whatever the page does.
    await expect(
      withTenant(
        { tenantId: IDS.tenantA, role: 'owner' },
        (tx) => tx.execute(sql`select * from platform_tenant_cost_month('2026-11-01'::date)`),
        { db }
      )
    ).rejects.toThrow();
  });

  it('SPEC-7-10-I1: a client context sees no load-test runs and cannot write one', async () => {
    const id = await recordScaleRun(workerDb, {
      gitSha: 'abc1234',
      environment: 'local',
      tenantCount: 5,
      scenario: 'dashboard_read',
      durationSeconds: 12,
      results: { latency: { p95: 40 } },
      passed: true,
      notes: 'integration test'
    });
    const runs = await listScaleRuns(va, 10, { db });
    expect(runs[0]).toMatchObject({ id, scenario: 'dashboard_read', passed: true, tenantCount: 5 });
    await expect(
      withTenant(
        { tenantId: IDS.tenantA, role: 'owner' },
        (tx) => tx.execute(sql`select count(*) from scale_test_runs`),
        { db }
      )
    ).rejects.toThrow();
    await expect(
      withTenant(
        { tenantId: IDS.tenantA, role: 'owner' },
        (tx) =>
          tx.execute(
            sql`select platform_record_scale_run('abc1234', 'local', 1, 'x', 1, '{}'::jsonb, true, null)`
          ),
        { db }
      )
    ).rejects.toThrow();
    // Never a production row.
    await expect(
      t.admin`insert into scale_test_runs (git_sha, environment, tenant_count, scenario, duration_seconds, results, passed)
        values ('abc1234', 'production', 1, 'x', 1, '{}', true)`
    ).rejects.toThrow();
  });
});
