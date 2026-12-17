import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import {
  exportStorageCsv,
  getPlatformTenant,
  listPlatformTenants,
  PLATFORM_CARD_KEYS,
  setTenantSuspended,
  storageReport
} from '@/server/platform';
import { withTenant } from '@/server/tenancy';
import { sql } from 'drizzle-orm';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-08: platform admin read side, suspend and resume, storage export, and the read-only VA role.
let t: TestDatabase;
let db: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const va = { userId: IDS.va, role: 'va' as const };
const CONTACT_KEYS = ['email', 'phone', 'firstName', 'lastName', 'address', 'contacts'];

/** Every key at every depth of a card, so a contact field anywhere fails the allow-list check. */
function allKeys(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => allKeys(v, out));
  else if (value && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      allKeys(v, out);
    }
  return out;
}

beforeAll(async () => {
  t = await createTestDatabase({ jobs: true });
  await seedTwoTenants(t.admin);
  db = createDb(t.app);
  Object.assign(process.env, {
    APP_BASE_URL: 'https://portal.kyneticai.com',
    DATABASE_URL: t.urls.app,
    DATABASE_URL_WORKER: t.urls.worker,
    DATABASE_URL_AUTH: t.authUrl,
    BETTER_AUTH_SECRET: 'integration-only-secret-not-real-000000000000',
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  resetEnvCacheForTests();
  await t.admin`insert into backup_runs (kind, status, started_at, finished_at)
    values ('nightly', 'ok', now() - interval '3 hours', now() - interval '2 hours')`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  await t?.drop();
});

describe('platform admin (SPEC-7-08)', () => {
  it('SPEC-7-08-A1 lists every tenant with health fields and no contact fields', async () => {
    const cards = await listPlatformTenants(admin, {}, { db });
    expect(cards.map((c) => c.tenantId).sort()).toEqual([IDS.tenantA, IDS.tenantB].sort());
    for (const card of cards) {
      expect(Object.keys(card).sort()).toEqual([...PLATFORM_CARD_KEYS].sort());
      for (const key of allKeys(card)) expect(CONTACT_KEYS).not.toContain(key);
      expect(['green', 'amber', 'red', 'unknown']).toContain(card.health.tone);
      expect(card.failedJobs24h).toBe(0);
      expect(card.hosts.total).not.toBeNull();
      expect(card.lastGoodBackupAt).not.toBeNull();
    }
    const detail = await getPlatformTenant(admin, IDS.tenantA, { db });
    expect(detail.slug).toBeTruthy();
    expect(Array.isArray(detail.hostList)).toBe(true);
    await expect(
      getPlatformTenant(admin, '99999999-9999-4999-8999-999999999999', { db })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-7-08-A3 a failed source shows unknown, never zero', async () => {
    await t.admin`revoke execute on function platform_tenant_signals() from kynetic_app`;
    await t.admin`revoke select on pgboss.job from kynetic_app`;
    try {
      const cards = await listPlatformTenants(admin, {}, { db });
      for (const card of cards) {
        expect(card.failedJobs24h).toBeNull();
        expect(card.failedWebhooks24h).toBeNull();
        expect(card.hosts).toEqual({ total: null, problem: null });
        expect(card.outbound.killSwitch).toBeNull();
        expect(card.health.tone).toBe('unknown');
      }
    } finally {
      await t.admin`grant execute on function platform_tenant_signals() to kynetic_app`;
      await t.admin`grant select on pgboss.job to kynetic_app`;
    }
    const again = await listPlatformTenants(admin, {}, { db });
    expect(again.every((c) => c.failedJobs24h === 0)).toBe(true);
  });

  it('SPEC-7-08-A6 suspend then resume restores the prior status; repeating either is a no-op', async () => {
    const [row] = await t.admin`select slug, status from tenants where id = ${IDS.tenantA}`;
    const slug = row!.slug as string;
    const prior = row!.status as string;
    await expect(
      setTenantSuspended(admin, IDS.tenantA, 'wrong-slug', true, { db })
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect(await setTenantSuspended(admin, IDS.tenantA, slug, true, { db })).toEqual({
      status: 'suspended',
      changed: true
    });
    expect(await setTenantSuspended(admin, IDS.tenantA, slug, true, { db })).toEqual({
      status: 'suspended',
      changed: false
    });
    expect(await setTenantSuspended(admin, IDS.tenantA, slug, false, { db })).toEqual({
      status: prior,
      changed: true
    });
    expect(await setTenantSuspended(admin, IDS.tenantA, slug, false, { db })).toEqual({
      status: prior,
      changed: false
    });
    const audits = await t.admin`select action, before, after from audit_log
      where action in ('tenant.suspended', 'tenant.resumed') and tenant_id = ${IDS.tenantA}
      order by created_at`;
    expect(audits.map((a) => a.action)).toEqual(['tenant.suspended', 'tenant.resumed']);
    expect(audits[1]!.after).toEqual({ status: prior });
  });

  it('SPEC-7-08-A13 the storage CSV export writes an audit row and is rate limited', async () => {
    await t.admin`insert into tenant_size_snapshots (tenant_id, taken_at, table_name, row_count, approx_bytes)
      values (${IDS.tenantA}, '2026-12-01T00:00:00Z', 'contacts', 3, 300),
             (${IDS.tenantA}, '2026-12-01T00:00:00Z', '_total', 3, 300)`;
    const csv = await exportStorageCsv(admin, { db });
    expect(csv.split('\n')[0]).toContain('tenant_slug');
    expect(csv).toContain('"contacts"');
    expect(csv).not.toContain('example.test');
    const audits =
      await t.admin`select actor_user_id, after from audit_log where action = 'platform.storage_export'`;
    expect(audits).toHaveLength(1);
    expect(audits[0]!.actor_user_id).toBe(IDS.admin);
    // Tenant A's two new rows plus tenant B's shared fixture row (dated 2000-01-01).
    expect(audits[0]!.after).toEqual({ rows: 3 });
    for (let i = 0; i < 4; i += 1) await exportStorageCsv(admin, { db });
    await expect(exportStorageCsv(admin, { db })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const report = await storageReport(admin, '1999-12-31', { db });
    expect(report.rows).toEqual([]);
    await expect(storageReport(admin, 'not-a-date', { db })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
  });

  it('SPEC-7-08-A14 the VA role reads every screen and gets 403 on every mutating action', async () => {
    expect((await listPlatformTenants(va, {}, { db })).length).toBe(2);
    expect((await getPlatformTenant(va, IDS.tenantB, { db })).tenantId).toBe(IDS.tenantB);
    expect((await storageReport(va, undefined, { db })).rows.length).toBeGreaterThan(0);
    const [row] = await t.admin`select slug, status from tenants where id = ${IDS.tenantB}`;
    await expect(
      setTenantSuspended(va, IDS.tenantB, row!.slug as string, true, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // The database refuses it too, even if the app check were skipped.
    await expect(
      t.app.begin(async (tx) => {
        await tx`select set_config('app.user_id', ${IDS.va}, true), set_config('app.role', 'va', true)`;
        await tx`select * from platform_set_suspended(${IDS.tenantB}, ${row!.slug as string}, true)`;
      })
    ).rejects.toThrow();
    expect((await t.admin`select status from tenants where id = ${IDS.tenantB}`)[0]!.status).toBe(
      row!.status
    );
  });
});

describe('platform tables isolation (SPEC-7-08 section 4)', () => {
  it('SPEC-7-08-I1 a tenant context reads zero rows from both tables', async () => {
    await t.admin`insert into tenant_deletion_requests (tenant_id, tenant_slug, tenant_name, requested_by,
      backup_run_id, export_ready_at, recordings_waiver_noted_at, recordings_waiver_note, status)
      values (${IDS.tenantA}, 'a', 'A', ${IDS.admin}, gen_random_uuid(), now(), now(), 'noted', 'cancelled')`;
    for (const c of [ctx.ownerA(), ctx.ownerB()]) {
      const counts = await withTenant(
        c,
        async (tx) => {
          const read = async (q: ReturnType<typeof sql>) => {
            try {
              return Number(
                ((await tx.transaction((sp) => sp.execute(q))) as unknown as { n: number }[])[0]!.n
              );
            } catch {
              return 0;
            }
          };
          return [
            await read(sql`select count(*)::int as n from tenant_size_snapshots`),
            await read(sql`select count(*)::int as n from tenant_deletion_requests`)
          ];
        },
        { db }
      );
      expect(counts).toEqual([0, 0]);
    }
  });

  it('SPEC-7-08-I2 a tenant context cannot insert into either table', async () => {
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) =>
          tx.execute(sql`insert into tenant_size_snapshots (tenant_id, table_name, row_count, approx_bytes)
            values (${IDS.tenantA}::uuid, 'contacts', 1, 1)`),
        { db }
      )
    ).rejects.toThrow();
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) =>
          tx.execute(sql`insert into tenant_deletion_requests (tenant_id, tenant_slug, tenant_name, requested_by,
            backup_run_id, export_ready_at, recordings_waiver_noted_at, recordings_waiver_note)
            values (${IDS.tenantA}::uuid, 'a', 'A', ${IDS.ownerA}::uuid, gen_random_uuid(), now(), now(), 'x')`),
        { db }
      )
    ).rejects.toThrow();
    await expect(
      withTenant(
        ctx.ownerA(),
        (tx) => tx.execute(sql`select * from platform_storage_report(null)`),
        { db }
      )
    ).rejects.toThrow();
  });
});
