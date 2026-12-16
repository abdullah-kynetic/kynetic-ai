import { sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import { registerWorker, scheduleRecurring } from '../jobs';
import { withSystem } from '../tenancy';

// SPEC-O1 section 6. Retention per DN-22: 30 days of full step detail (failed runs too), 13 months
// of headers. The SECURITY DEFINER functions (migration 1112) require the system role.
export const RUNS_REAP_CRON = '*/5 * * * *';
export const RUNS_RETENTION_CRON = '45 4 * * *';
export const DETAIL_DAYS = 30;
export const HEADER_MONTHS = 13;
export const ABANDONED_MINUTES = 15;

export async function reapRuns(opts: { db?: Db } = {}): Promise<number> {
  const rows = await withSystem(
    (tx) => tx.execute(sql`select runs_reap(${ABANDONED_MINUTES}) as n`),
    { db: opts.db ?? getWorkerDb() }
  );
  return Number((Array.from(rows)[0] as { n: number }).n);
}

export async function purgeRuns(opts: { db?: Db } = {}): Promise<number> {
  const rows = await withSystem(
    (tx) =>
      tx.execute(sql`select runs_retention(${DETAIL_DAYS}, ${DETAIL_DAYS}, ${HEADER_MONTHS}) as n`),
    { db: opts.db ?? getWorkerDb() }
  );
  return Number((Array.from(rows)[0] as { n: number }).n);
}

export async function registerRunsWorkers(): Promise<void> {
  await registerWorker('runs.reap', async () => {
    await reapRuns();
  });
  await registerWorker('runs.retention', async () => {
    await purgeRuns();
  });
}

export async function scheduleRunsJobs(): Promise<void> {
  await scheduleRecurring('worker', 'runs.reap', RUNS_REAP_CRON, {}, 'runs-reap-5min');
  await scheduleRecurring(
    'worker',
    'runs.retention',
    RUNS_RETENTION_CRON,
    {},
    'runs-retention-daily'
  );
}
