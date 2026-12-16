import { sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import { registerWorker, scheduleRecurring } from '../jobs';
import { withSystem, withTenant } from '../tenancy';
import { expireApprovals } from './index';

export const APPROVALS_EXPIRE_CRON = '*/15 * * * *';

/** Expires overdue pending approvals, tenant by tenant. Returns how many expired. */
export async function runApprovalExpiry(opts: { db?: Db; now?: Date } = {}): Promise<number> {
  const db = opts.db ?? getWorkerDb();
  const rows = await withSystem(
    (tx) =>
      tx.execute<{ tenant_id: string }>(sql`select tenant_id from approvals_expiring_tenants()`),
    { db }
  );
  let n = 0;
  for (const r of Array.from(rows)) {
    n += await withTenant(
      { tenantId: r.tenant_id, role: 'system' },
      (tx) => expireApprovals(tx, opts.now),
      { db }
    );
  }
  return n;
}

export async function registerApprovalWorkers(): Promise<void> {
  await registerWorker('approvals.expire', async () => {
    await runApprovalExpiry();
  });
}

export async function scheduleApprovalJobs(): Promise<void> {
  await scheduleRecurring(
    'worker',
    'approvals.expire',
    APPROVALS_EXPIRE_CRON,
    {},
    'approvals-expire-15min'
  );
}
