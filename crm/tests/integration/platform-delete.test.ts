import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const SLOW = 120_000;
import { sql } from 'drizzle-orm';
import type { StorageAdapter } from '@/server/adapters/storage';
import { createDb, type Db } from '@/server/db/client';
import { resetEnvCacheForTests } from '@/server/env';
import { stopJobs } from '@/server/jobs';
import {
  cancelTenantDeletion,
  deletionChecks,
  listDeletionRequests,
  requestTenantDeletion,
  resumeTenantDeletion,
  runTenantDeletion
} from '@/server/platform';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-7-08 sections 5, 7 and 8: guarded client deletion. Runs only against this throwaway test database.
let t: TestDatabase;
let db: Db;
let workerDb: Db;
const admin = { userId: IDS.admin, role: 'admin' as const };
const va = { userId: IDS.va, role: 'va' as const };
const WAIVER =
  'Owner confirmed by email on 2026-12-10 that they do not need recordings or transcripts.';

/** An in-memory storage with list support, so the prefix delete can be checked. */
function memoryStorage(keys: string[]): StorageAdapter & { keys: Set<string> } {
  const store = new Set(keys);
  return {
    keys: store,
    async put(key: string) {
      store.add(key);
    },
    async get() {
      return null;
    },
    async remove(key: string) {
      store.delete(key);
    },
    async signedGetUrl(key: string) {
      return `https://example.test/${key}`;
    },
    async list(prefix: string) {
      return [...store]
        .filter((k) => k.startsWith(prefix))
        .map((key) => ({ key, lastModified: new Date(), size: 1 }));
    }
  } as unknown as StorageAdapter & { keys: Set<string> };
}

function setFlag(on: boolean) {
  process.env.TENANT_DELETE_ENABLED = on ? 'true' : 'false';
  resetEnvCacheForTests();
}

async function slugOf(tenantId: string): Promise<string> {
  const [row] = await t.admin<{ slug: string }[]>`select slug from tenants where id = ${tenantId}`;
  return row!.slug;
}

/** Puts a tenant in the state every pre-condition needs: offboarded, due, backed up, export downloaded. */
async function makeDeletable(tenantId: string) {
  await t.admin`update tenants set status = 'offboarded', offboarded_at = now() - interval '40 days',
    deletion_due_on = current_date - 1, legal_hold_at = null where id = ${tenantId}`;
  await t.admin`insert into backup_runs (kind, status, started_at, finished_at)
    values ('nightly', 'ok', now() - interval '2 hours', now() - interval '1 hour')`;
  await t.admin`insert into tenant_exports (tenant_id, storage_key, status, ready_at)
    values (${tenantId}, ${`${tenantId}/exports/x.zip`}, 'ready', now() - interval '30 days')`;
  await t.admin`insert into audit_log (tenant_id, actor_user_id, action, entity, entity_id)
    values (${tenantId}, ${IDS.admin}, 'tenant.export_download', 'tenant_export', 'x')`;
}

/** Row counts for one tenant in every table that has a tenant_id. */
async function tenantRowCounts(tenantId: string): Promise<Record<string, number>> {
  const tables = await t.admin<{ relname: string }[]>`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
       and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
     order by 1`;
  const out: Record<string, number> = {};
  for (const { relname } of tables) {
    const [row] = await t.admin.unsafe(
      `select count(*)::int as n from "${relname}" where tenant_id = $1`,
      [tenantId]
    );
    out[relname] = Number(row!.n);
  }
  return out;
}

async function request(
  tenantId: string,
  over: Partial<{ slug: string; phrase: string; waiverNote: string }> = {}
) {
  const slug = await slugOf(tenantId);
  // The request rule is 2 per day per staff user; these tests ask many times on purpose.
  await t.admin`delete from rate_limits`;
  return requestTenantDeletion(
    admin,
    tenantId,
    { slug, phrase: `DELETE ${slug}`, waiverNote: WAIVER, ...over },
    { db }
  );
}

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
    APP_ENCRYPTION_KEY: 'integration-only-encryption-key-not-real'
  });
  setFlag(true);
}, 120_000);
afterAll(async () => {
  setFlag(false);
  await stopJobs();
  await t?.drop();
});
beforeEach(async () => {
  setFlag(true);
  await t.admin`delete from rate_limits`.catch(() => undefined);
});

describe('client deletion (SPEC-7-08)', () => {
  it('SPEC-7-08-A9 every tenant_id table is in the delete order or on the keep-list, and the job may delete it', async () => {
    const schema = await t.admin<{ relname: string }[]>`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
         and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)`;
    const order = await t.admin<
      { pos: number; table_name: string }[]
    >`select * from platform_delete_order()`;
    const [{ keep }] = await t.admin<
      { keep: string[] }[]
    >`select platform_delete_keep_list() as keep`;
    expect(keep.sort()).toEqual(['audit_log', 'tenant_deletion_requests']);
    const covered = new Set([...order.map((o) => o.table_name), ...keep]);
    expect(schema.map((s) => s.relname).filter((n) => !covered.has(n))).toEqual([]);
    expect(new Set(order.map((o) => o.table_name)).size).toBe(order.length);
    // Children come before the tables they point at.
    const posOf = new Map(order.map((o) => [o.table_name, o.pos]));
    const fks = await t.admin<{ child: string; parent: string }[]>`
      select ch.relname as child, pa.relname as parent from pg_constraint k
        join pg_class ch on ch.oid = k.conrelid join pg_class pa on pa.oid = k.confrelid
       where k.contype = 'f' and ch.relname <> pa.relname`;
    for (const fk of fks)
      if (posOf.has(fk.child) && posOf.has(fk.parent))
        expect(posOf.get(fk.child)!, `${fk.child} before ${fk.parent}`).toBeLessThanOrEqual(
          posOf.get(fk.parent)!
        );
    // A new tenant table without a grant to the deleting role fails here, not in production.
    const missing = await t.admin<{ table_name: string }[]>`
      select o.table_name from platform_delete_order() o
       where not has_table_privilege('kynetic_rollup', format('public.%I', o.table_name), 'DELETE')
          or not has_table_privilege('kynetic_rollup', format('public.%I', o.table_name), 'SELECT')`;
    expect(missing.map((m) => m.table_name)).toEqual([]);
  });

  it('SPEC-7-08-A7 each missing pre-condition gives its own code and deletes nothing', async () => {
    const tenant = IDS.tenantB;
    const before = await tenantRowCounts(tenant);
    const code = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return 'none';
      } catch (err) {
        const e = err as {
          code?: string;
          message?: string;
          fieldErrors?: Record<string, string[]>;
        };
        return e.fieldErrors?.reason?.[0] ?? e.code ?? e.message;
      }
    };
    // Not offboarded at all.
    expect(await code(() => request(tenant))).toBe('NOT_OFFBOARDED');
    await t.admin`update tenants set status = 'offboarded', offboarded_at = now() - interval '5 days',
      deletion_due_on = current_date + 25 where id = ${tenant}`;
    expect(await code(() => request(tenant))).toBe('DUE_DATE_NOT_REACHED');
    await t.admin`update tenants set deletion_due_on = current_date - 1 where id = ${tenant}`;
    expect(await code(() => request(tenant))).toBe('NO_GOOD_BACKUP');
    await t.admin`insert into backup_runs (kind, status, started_at, finished_at)
      values ('restore_test', 'ok', now() - interval '2 hours', now() - interval '1 hour'),
             ('nightly', 'failed', now() - interval '2 hours', now() - interval '1 hour')`;
    expect(await code(() => request(tenant))).toBe('NO_GOOD_BACKUP');
    await t.admin`insert into backup_runs (kind, status, started_at, finished_at)
      values ('manual', 'ok', now() - interval '2 hours', now() - interval '1 hour')`;
    expect(await code(() => request(tenant))).toBe('EXPORT_NOT_DOWNLOADED');
    await t.admin`insert into tenant_exports (tenant_id, storage_key, status, ready_at)
      values (${tenant}, ${`${tenant}/exports/b.zip`}, 'ready', now() - interval '4 days')`;
    // Built but never downloaded still refuses.
    expect(await code(() => request(tenant))).toBe('EXPORT_NOT_DOWNLOADED');
    await t.admin`insert into audit_log (tenant_id, actor_user_id, action, entity, entity_id)
      values (${tenant}, ${IDS.admin}, 'tenant.export_download', 'tenant_export', 'b')`;
    // Queued work for this tenant refuses the request.
    await t.admin`insert into pgboss.job (name, data, state)
      values ('event.dispatch', jsonb_build_object('tenantId', ${tenant}::text), 'created')`;
    expect(await code(() => request(tenant))).toBe('ACTIVE_JOBS');
    await t.admin`delete from pgboss.job where data->>'tenantId' = ${tenant}`;
    // The typed slug and the typed phrase must match exactly.
    expect(await code(() => request(tenant, { slug: 'not-the-slug' }))).toBe('VALIDATION_FAILED');
    expect(await code(() => request(tenant, { phrase: 'delete it' }))).toBe('VALIDATION_FAILED');
    // A VA cannot ask, and the flag being off refuses before anything else.
    await expect(
      requestTenantDeletion(va, tenant, { slug: 'x', phrase: 'x', waiverNote: WAIVER }, { db })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    setFlag(false);
    expect(await code(() => request(tenant))).toBe('FLAG_OFF');
    setFlag(true);
    // Two requests a day per staff user: the third is refused before any check runs.
    await t.admin`delete from rate_limits`;
    const slug = await slugOf(tenant);
    const raw = () =>
      requestTenantDeletion(
        admin,
        tenant,
        { slug: 'nope', phrase: `DELETE ${slug}`, waiverNote: WAIVER },
        { db }
      );
    expect(await code(raw)).toBe('VALIDATION_FAILED');
    expect(await code(raw)).toBe('VALIDATION_FAILED');
    expect(await code(raw)).toBe('RATE_LIMITED');
    const checks = await deletionChecks(va, tenant, { db });
    expect(checks).toMatchObject({
      NOT_PROTECTED: true,
      NO_LEGAL_HOLD: true,
      OFFBOARDED: true,
      DUE_DATE_REACHED: true,
      GOOD_BACKUP: true,
      EXPORT_DOWNLOADED: true
    });
    // Nothing was deleted and no request was opened (the test itself added the backup, export and audit rows).
    const touched = ['audit_log', 'tenant_exports', 'tenant_deletion_requests'];
    const strip = (c: Record<string, number>) =>
      Object.fromEntries(Object.entries(c).filter(([k]) => !touched.includes(k)));
    expect(strip(await tenantRowCounts(tenant))).toEqual(strip(before));
    const open = (await listDeletionRequests(admin, tenant, { db })).filter((r) =>
      ['requested', 'running'].includes(r.status)
    );
    expect(open).toEqual([]);
  });

  it('SPEC-7-08-A17 deletion is refused without the written recordings confirmation', async () => {
    const tenant = IDS.tenantB;
    for (const waiverNote of ['', '   ', 'x'.repeat(501)]) {
      await expect(request(tenant, { waiverNote })).rejects.toMatchObject({
        code: 'CONFLICT',
        fieldErrors: { reason: ['RECORDINGS_WAIVER_MISSING'] }
      });
    }
    const opened = await request(tenant);
    const [row] = await t.admin<
      { recordings_waiver_note: string; recordings_waiver_noted_at: Date }[]
    >`
      select recordings_waiver_note, recordings_waiver_noted_at from tenant_deletion_requests where id = ${opened.requestId}`;
    expect(row!.recordings_waiver_note).toBe(WAIVER);
    expect(row!.recordings_waiver_noted_at).toBeTruthy();
    // A second open request for the same client is refused; cancelling frees the slot.
    await expect(request(tenant)).rejects.toMatchObject({
      fieldErrors: { reason: ['OPEN_REQUEST'] }
    });
    expect(await cancelTenantDeletion(admin, opened.requestId, { db })).toEqual({
      status: 'cancelled'
    });
    await t.admin`delete from pgboss.job where name = 'tenant.delete' or data->>'tenantId' = ${tenant}`;
  });

  it('SPEC-7-08-A12 a legal hold refuses deletion', async () => {
    const tenant = IDS.tenantB;
    await t.admin`update tenants set legal_hold_at = now() where id = ${tenant}`;
    await expect(request(tenant)).rejects.toMatchObject({
      fieldErrors: { reason: ['LEGAL_HOLD'] }
    });
    expect((await deletionChecks(admin, tenant, { db })).NO_LEGAL_HOLD).toBe(false);
    await t.admin`update tenants set legal_hold_at = null where id = ${tenant}`;
  });

  it('SPEC-7-08-A10 tenant zero, AA Auto Body and protected demo records are refused', async () => {
    const tenant = IDS.tenantB;
    const [orig] = await t.admin<
      { name: string; slug: string }[]
    >`select name, slug from tenants where id = ${tenant}`;
    const expectProtected = async () => {
      await expect(request(tenant)).rejects.toMatchObject({
        fieldErrors: { reason: ['PROTECTED'] }
      });
      expect((await deletionChecks(admin, tenant, { db })).NOT_PROTECTED).toBe(false);
    };
    try {
      await t.admin`update tenants set name = 'Kynetic Restoration (Demo)' where id = ${tenant}`;
      await expectProtected();
      await t.admin`update tenants set name = 'AA Auto Body Shop' where id = ${tenant}`;
      await expectProtected();
      await t.admin`update tenants set name = ${orig!.name}, slug = 'aa-auto-body-shop' where id = ${tenant}`;
      await expectProtected();
      await t.admin`update tenants set slug = ${orig!.slug} where id = ${tenant}`;
      // Tenant zero: Kynetic's own agency workspace.
      await t.admin`insert into agency_workspaces (tenant_id, workspace_key) values (${tenant}, 'kynetic_synthetic')`;
      await expectProtected();
      await t.admin`delete from agency_workspaces where tenant_id = ${tenant}`;
      // A seeded demo workspace.
      await t.admin`insert into demo_seed_records (tenant_id, table_name, record_id, seed_batch)
        values (${tenant}, 'contacts', gen_random_uuid(), 'test-batch')`;
      await expectProtected();
      await t.admin`delete from demo_seed_records where tenant_id = ${tenant} and seed_batch = 'test-batch'`;
    } finally {
      await t.admin`update tenants set name = ${orig!.name}, slug = ${orig!.slug} where id = ${tenant}`;
    }
    expect((await deletionChecks(admin, tenant, { db })).NOT_PROTECTED).toBe(true);
  });

  it(
    'SPEC-7-08-A8 deletes the tenant rows and storage prefix, leaves the other tenant, keeps a certificate',
    async () => {
      const victim = IDS.tenantA;
      const other = IDS.tenantB;
      await makeDeletable(victim);
      const otherBefore = await tenantRowCounts(other);
      const victimBefore = await tenantRowCounts(victim);
      expect(Object.values(victimBefore).some((n) => n > 0)).toBe(true);
      const storage = memoryStorage([
        `${victim}/calls/rec-1.mp3`,
        `${victim}/exports/x.zip`,
        `${victim}/uploads/a.pdf`,
        `${other}/calls/rec-1.mp3`
      ]);
      const slug = await slugOf(victim);
      const { requestId } = await request(victim);
      const result = await runTenantDeletion(requestId, {
        db: workerDb,
        storage
      });
      expect(result.status).toBe('done');
      // The victim is gone from every tenant table except the keep-list, and its tenants row is gone.
      const after = await tenantRowCounts(victim);
      for (const [table, n] of Object.entries(after))
        if (!['audit_log', 'tenant_deletion_requests'].includes(table)) expect(n, table).toBe(0);
      const [gone] = await t.admin<
        { n: number }[]
      >`select count(*)::int as n from tenants where id = ${victim}`;
      expect(gone!.n).toBe(0);
      expect([...storage.keys]).toEqual([`${other}/calls/rec-1.mp3`]);
      // The other tenant is untouched, table by table.
      const otherAfter = await tenantRowCounts(other);
      expect(otherAfter).toEqual(otherBefore);
      // The certificate: business name and slug, counts per table, the backup it relies on.
      const [cert] = await t.admin<
        {
          status: string;
          tenant_slug: string;
          tenant_name: string;
          row_counts: Record<string, number>;
          backup_run_id: string;
        }[]
      >`select status, tenant_slug, tenant_name, row_counts, backup_run_id from tenant_deletion_requests where id = ${requestId}`;
      expect(cert!.status).toBe('done');
      expect(cert!.tenant_slug).toBe(slug);
      expect(cert!.backup_run_id).toBeTruthy();
      expect(cert!.row_counts._storage_objects).toBe(3);
      expect(cert!.row_counts.tenants).toBe(1);
      for (const [table, n] of Object.entries(victimBefore))
        if (!['audit_log', 'tenant_deletion_requests'].includes(table))
          expect(cert!.row_counts[table], table).toBe(n);
      const audit = await t.admin<{ action: string }[]>`
      select action from audit_log where tenant_id = ${victim} and action like 'tenant.delete%' order by created_at`;
      expect(audit.map((a) => a.action)).toEqual(['tenant.delete_requested', 'tenant.deleted']);
      // Append-only tables still refuse a delete outside the job.
      await expect(t.app`delete from audit_log where tenant_id = ${other}`).rejects.toThrow();
    },
    SLOW
  );

  it(
    'SPEC-7-08-A11 a crash after step N resumes at step N+1 and finishes',
    async () => {
      const victim = IDS.tenantB;
      await t.admin`delete from pgboss.job where data->>'tenantId' = ${victim}`;
      await makeDeletable(victim);
      const storage = memoryStorage([`${victim}/calls/r.mp3`]);
      const { requestId } = await request(victim);
      const partial = await runTenantDeletion(requestId, {
        db: workerDb,
        storage,
        maxSteps: 3
      });
      expect(partial.status).toBe('running');
      const [mid] = await t.admin<{ step: number; row_counts: Record<string, number> }[]>`
      select step, row_counts from tenant_deletion_requests where id = ${requestId}`;
      expect(mid!.step).toBe(4);
      expect(
        Object.keys(mid!.row_counts).filter((k) => k !== '_storage_objects').length
      ).toBeGreaterThanOrEqual(3);
      // The kill switch: with the flag off the job stops before its next step and is marked failed.
      setFlag(false);
      const stopped = await runTenantDeletion(requestId, {
        db: workerDb,
        storage
      });
      expect(stopped.status).toBe('failed');
      const [failed] = await t.admin<{ status: string; error_code: string; step: number }[]>`
      select status, error_code, step from tenant_deletion_requests where id = ${requestId}`;
      expect(failed).toMatchObject({
        status: 'failed',
        error_code: 'FLAG_OFF',
        step: 4
      });
      // A person resumes; it carries on at step 4, not from the start.
      setFlag(true);
      await resumeTenantDeletion(admin, requestId, { db });
      const order = await t.admin<
        { pos: number; table_name: string }[]
      >`select * from platform_delete_order() order by pos`;
      const lastPos = Math.max(...order.map((o) => o.pos));
      const done = await runTenantDeletion(requestId, {
        db: workerDb,
        storage
      });
      expect(done.status).toBe('done');
      expect(done.step).toBe(lastPos + 2);
      const [cert] = await t.admin<{ row_counts: Record<string, number> }[]>`
      select row_counts from tenant_deletion_requests where id = ${requestId}`;
      expect(
        Object.keys(cert!.row_counts).filter((k) => !k.startsWith('_') && k !== 'tenants')
      ).toHaveLength(order.length);
      const [gone] = await t.admin<
        { n: number }[]
      >`select count(*)::int as n from tenants where id = ${victim}`;
      expect(gone!.n).toBe(0);
      // The app role cannot run a step itself.
      await expect(
        db.execute(sql`select * from platform_delete_step(${requestId}::uuid)`)
      ).rejects.toThrow();
    },
    SLOW
  );
});
