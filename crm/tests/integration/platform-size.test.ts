import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeStorage } from '@/server/adapters/storage/fake';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import { runSizeSnapshotFanout, snapshotTenant, storageReport } from '@/server/platform';
import { lastSnapshotAt, measureTenant } from '@/server/platform/size';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-08 section 6: the nightly DB size per client snapshot.
let t: TestDatabase;
let app: Db;
let worker: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const storage = new FakeStorage();
const DAY = new Date('2026-12-17T03:15:00Z');

beforeAll(async () => {
  t = await createTestDatabase({ jobs: true });
  await seedTwoTenants(t.admin);
  app = createDb(t.app);
  worker = createDb(t.worker);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: t.urls.app,
    DATABASE_URL_WORKER: t.urls.worker,
    DATABASE_URL_AUTH: t.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  resetEnvCacheForTests();
  // Extra rows for tenant A only, so a count that leaked across tenants would show.
  for (let i = 0; i < 5; i += 1)
    await t.admin`insert into contacts (tenant_id, first_name, emails, primary_email)
      values (${IDS.tenantA}, ${`Size ${i}`}, ${[`size-${i}@example.test`]}, ${`size-${i}@example.test`})`;
  await storage.put(`${IDS.tenantA}/docs/a.pdf`, new Uint8Array(1000));
  await storage.put(`${IDS.tenantA}/docs/b.pdf`, new Uint8Array(250));
  await storage.put(`${IDS.tenantB}/docs/c.pdf`, new Uint8Array(99));
}, 120_000);
afterAll(async () => {
  await stopJobs();
  await t?.drop();
});

const exact = async (table: string, tenantId: string) => {
  const [row] = await t.admin.unsafe(
    `select count(*)::int as n, coalesce(sum(pg_column_size(x.*)), 0)::bigint as b
       from ${table} x where tenant_id = $1`,
    [tenantId]
  );
  return { rows: Number(row!.n), bytes: Number(row!.b) };
};

describe('size snapshot (SPEC-7-08)', () => {
  it('SPEC-7-08-A4 counts a seeded tenant exactly, sums bytes within tolerance and skips other tenants', async () => {
    const size = await measureTenant(IDS.tenantA, { db: worker, storage });
    const contacts = size.tables.find((x) => x.table === 'contacts')!;
    const truth = await exact('contacts', IDS.tenantA);
    expect(contacts.rows).toBe(truth.rows);
    expect(contacts.rows).toBe((await exact('contacts', IDS.tenantB)).rows + 5);
    // Tolerance: the superuser and the tenant context see the same tuples, so bytes match within 5%.
    expect(Math.abs(contacts.bytes - truth.bytes)).toBeLessThanOrEqual(truth.bytes * 0.05);
    for (const table of ['deals', 'pipelines', 'audit_log']) {
      const row = size.tables.find((x) => x.table === table);
      if (row) expect(row.rows).toBe((await exact(table, IDS.tenantA)).rows);
    }
    expect(size.storageBytes).toBe(1250);
    expect(size.tables.some((x) => x.table === 'tenant_size_snapshots')).toBe(false);

    await snapshotTenant(IDS.tenantA, { db: worker, storage, now: DAY });
    const report = await storageReport(admin, undefined, { db: app });
    const total = report.rows.find((r) => r.tenantId === IDS.tenantA && r.table === '_total')!;
    const summed = report.rows
      .filter((r) => r.tenantId === IDS.tenantA && r.table !== '_total')
      .reduce((s, r) => s + r.rows, 0);
    expect(total.rows).toBe(summed);
    expect(total.storageBytes).toBe(1250);
    expect(total.takenAt.slice(0, 10)).toBe('2026-12-17');
    // Tenant B was never measured here; its only rows are the shared fixture's dated 2000-01-01.
    expect(report.rows.some((r) => r.tenantId === IDS.tenantB && r.takenAt > '2001')).toBe(false);
    expect(await lastSnapshotAt({ db: worker })).not.toBeNull();
  });

  it('SPEC-7-08-A5 running the snapshot twice on one day leaves one set of rows', async () => {
    const count = async () =>
      Number(
        (
          await t.admin`select count(*)::int as n from tenant_size_snapshots
            where tenant_id = ${IDS.tenantA} and taken_at = '2026-12-17T00:00:00Z'`
        )[0]!.n
      );
    await snapshotTenant(IDS.tenantA, { db: worker, storage, now: DAY });
    const first = await count();
    await t.admin`insert into contacts (tenant_id, first_name, emails, primary_email)
      values (${IDS.tenantA}, 'Late', ${['late@example.test']}, 'late@example.test')`;
    await snapshotTenant(IDS.tenantA, {
      db: worker,
      storage,
      now: new Date('2026-12-17T20:00:00Z')
    });
    expect(await count()).toBe(first);
    const [total] = await t.admin`select row_count from tenant_size_snapshots
      where tenant_id = ${IDS.tenantA} and table_name = 'contacts' and taken_at = '2026-12-17T00:00:00Z'`;
    expect(Number(total!.row_count)).toBe((await exact('contacts', IDS.tenantA)).rows);

    // A new UTC day adds a second set; the report shows the latest.
    await snapshotTenant(IDS.tenantA, {
      db: worker,
      storage,
      now: new Date('2026-12-18T03:15:00Z')
    });
    const days =
      await t.admin`select distinct taken_at from tenant_size_snapshots where tenant_id = ${IDS.tenantA} and taken_at > '2001-01-01'`;
    expect(days).toHaveLength(2);
    const asOf = await storageReport(admin, '2026-12-17', { db: app });
    const mine = asOf.rows.filter((r) => r.tenantId === IDS.tenantA);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.takenAt.startsWith('2026-12-17'))).toBe(true);
  });

  it('fans out one job per tenant per day and refuses the write outside the system role', async () => {
    const sent: string[] = [];
    const out = await runSizeSnapshotFanout({
      db: worker,
      now: DAY,
      send: async (payload, key) => {
        sent.push(key);
        return payload.tenantId;
      }
    });
    expect(out.queued).toBe(2);
    expect(sent).toContain(`size:${IDS.tenantA}:2026-12-17`);
    await expect(
      t.app.begin(async (tx) => {
        await tx`select set_config('app.role', 'admin', true), set_config('app.user_id', ${IDS.admin}, true)`;
        await tx`select platform_record_size_snapshot(${IDS.tenantA}, '2026-12-17', '[]'::jsonb, null)`;
      })
    ).rejects.toThrow();
  });
});
