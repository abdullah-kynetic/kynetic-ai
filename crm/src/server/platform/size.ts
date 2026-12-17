import { sql } from 'drizzle-orm';
import { getStorage, type StorageAdapter } from '../adapters/storage';
import { getWorkerDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { enqueue, registerWorker, scheduleRecurring } from '../jobs';
import { withSystem, withTenant } from '../tenancy';

// SPEC-7-08 section 6: the nightly DB size per client snapshot. Counting runs one tenant at a time in
// that tenant's own read-only context, so RLS keeps every other tenant's rows out of the count (A4).
// The rows are then written through a system-only function keyed on the UTC day, so a second run on
// the same day replaces the first instead of adding to it (A5).

export const SIZE_SNAPSHOT_CRON = '15 3 * * *';

export type TableSize = { table: string; rows: number; bytes: number };
export type TenantSize = { tables: TableSize[]; storageBytes: number | null; skipped: string[] };

type Deps = { db?: Db; storage?: StorageAdapter | null; now?: Date };

const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Tables in public with a tenant_id column that the worker role may read, in name order. */
async function tenantTables(db: Db): Promise<string[]> {
  const rows = (await db.execute(sql`
    select c.relname::text as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
     where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
       and has_table_privilege(c.oid, 'SELECT')
     order by 1`)) as unknown as { name: string }[];
  return rows.map((r) => r.name).filter((n) => n !== 'tenant_size_snapshots');
}

/**
 * Rows and approximate bytes per table for one tenant. Bytes are the sum of pg_column_size over the
 * tenant's rows (heap tuple data, no indexes or TOAST overhead): a stated approximation, not disk use.
 * A table the count cannot read is listed in `skipped` and left out, never counted as zero.
 */
export async function measureTenant(tenantId: string, deps: Deps = {}): Promise<TenantSize> {
  const db = deps.db ?? getWorkerDb();
  const names = await tenantTables(db);
  const tables: TableSize[] = [];
  const skipped: string[] = [];
  await withTenant(
    { tenantId, role: 'system', readOnly: true },
    async (tx) => {
      for (const name of names) {
        try {
          const [row] = (await tx.transaction((sp) =>
            sp.execute(
              sql`select count(*)::bigint as rows, coalesce(sum(pg_column_size(x.*)), 0)::bigint as bytes
                    from ${sql.identifier(name)} x where x.tenant_id = ${tenantId}::uuid`
            )
          )) as unknown as { rows: string | number; bytes: string | number }[];
          tables.push({
            table: name,
            rows: Number(row?.rows ?? 0),
            bytes: Number(row?.bytes ?? 0)
          });
        } catch {
          skipped.push(name);
        }
      }
    },
    { db }
  );
  let storageBytes: number | null = null;
  try {
    const storage = deps.storage === undefined ? getStorage() : deps.storage;
    if (storage?.list) {
      const objects = await storage.list(`${tenantId}/`);
      storageBytes = objects.every((o) => typeof o.size === 'number')
        ? objects.reduce((sum, o) => sum + (o.size ?? 0), 0)
        : null;
    }
  } catch {
    storageBytes = null;
  }
  return { tables, storageBytes, skipped };
}

/** Measures one tenant and stores the result for today's UTC day. Returns the tables written. */
export async function snapshotTenant(tenantId: string, deps: Deps = {}): Promise<number> {
  const db = deps.db ?? getWorkerDb();
  const now = deps.now ?? new Date();
  const size = await measureTenant(tenantId, { ...deps, db });
  const rows = size.tables.filter((t) => t.rows > 0 || t.bytes > 0);
  return withSystem(
    async (tx) => {
      const [out] = (await tx.execute(
        sql`select platform_record_size_snapshot(${tenantId}::uuid, ${utcDay(now)}::date,
              ${JSON.stringify(rows)}::jsonb, ${size.storageBytes}::bigint) as n`
      )) as unknown as { n: number }[];
      await emitEvent(tx, {
        name: 'platform.size_snapshot_done',
        tenantId,
        actor: { type: 'system' },
        payload: { tables: rows.length, skipped: size.skipped.length }
      });
      return Number(out?.n ?? 0);
    },
    { db }
  );
}

export async function listSnapshotTenants(opts: { db?: Db } = {}): Promise<string[]> {
  const rows = (await withSystem(
    (tx) => tx.execute(sql`select tenant_id from platform_snapshot_tenants()`),
    opts
  )) as unknown as { tenant_id: string }[];
  return rows.map((r) => r.tenant_id);
}

/** Queues one job per tenant for today. The singleton key stops a second queued job the same day. */
export async function runSizeSnapshotFanout(
  opts: {
    db?: Db;
    now?: Date;
    send?: (payload: { tenantId: string }, singletonKey: string) => Promise<string | null>;
  } = {}
): Promise<{ queued: number }> {
  const day = utcDay(opts.now ?? new Date());
  const send =
    opts.send ??
    ((payload, singletonKey) => enqueue('platform.size_snapshot', payload, { singletonKey }));
  let queued = 0;
  for (const tenantId of await listSnapshotTenants(opts))
    if (await send({ tenantId }, `size:${tenantId}:${day}`)) queued += 1;
  return { queued };
}

export async function lastSnapshotAt(opts: { db?: Db } = {}): Promise<Date | null> {
  const rows = (await withSystem(
    (tx) => tx.execute(sql`select platform_last_snapshot_at() as at`),
    opts
  )) as unknown as { at: Date | string | null }[];
  return rows[0]?.at ? new Date(rows[0].at) : null;
}

type SnapshotJob = { tenantId?: string };

/** The job no-ops while PLATFORM_SIZE_SNAPSHOT_ENABLED is off (section 8). */
export async function registerSizeSnapshotWorker(): Promise<void> {
  await registerWorker<SnapshotJob>('platform.size_snapshot', async (job, ctx) => {
    if (!getEnv().PLATFORM_SIZE_SNAPSHOT_ENABLED) return;
    const db = getWorkerDb();
    if (!job.tenantId) {
      await runSizeSnapshotFanout({ db });
      return;
    }
    try {
      await snapshotTenant(job.tenantId, { db });
    } catch (err) {
      if (ctx.retryCount + 1 >= ctx.retryLimit)
        await withSystem(
          (tx) =>
            tx.execute(
              sql`select record_staff_notification('ops_alert', 'Size snapshot failed',
                ${`The size snapshot for client ${job.tenantId} failed after all retries. The storage report shows it as stale.`},
                '/admin/platform/storage', ${`size-snapshot:${job.tenantId}:${utcDay(new Date())}`})`
            ),
          { db }
        );
      throw err;
    }
  });
}

export async function scheduleSizeSnapshot(): Promise<void> {
  await scheduleRecurring(
    'worker',
    'platform.size_snapshot',
    SIZE_SNAPSHOT_CRON,
    {},
    'platform-size-snapshot'
  );
}
