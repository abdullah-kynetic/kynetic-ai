import { sql, type SQL } from 'drizzle-orm';
import { PgBoss, type Db as IDatabase, type SendOptions } from 'pg-boss';
import type { Tx } from '../db/client';
import { getEnv } from '../env';
import { currentRun, isCorrelationId, withRun } from '../runs';
import { JOBS_SCHEMA, QUEUES, type QueueName } from './queues';

export { QUEUES, type QueueName };

export type JobContext = { jobId: string; retryCount: number; retryLimit: number };
export type JobHandler<T> = (data: T, job: JobContext) => Promise<void>;

type Role = 'app' | 'worker';
const boss: Partial<Record<Role, PgBoss>> = {};

/**
 * One pg-boss client per process and role. The web app enqueues as kynetic_app; the worker works
 * jobs as kynetic_worker. Neither runs migrations or maintenance (setupJobs does, as the owner).
 */
export async function getBoss(role: Role): Promise<PgBoss> {
  if (!boss[role]) {
    const env = getEnv();
    const url =
      role === 'worker' ? (env.DATABASE_URL_WORKER ?? env.DATABASE_URL) : env.DATABASE_URL;
    const b = new PgBoss({
      connectionString: url,
      schema: JOBS_SCHEMA,
      max: role === 'worker' ? 5 : 2,
      migrate: false,
      createSchema: false,
      supervise: role === 'worker',
      schedule: role === 'worker',
      registerInstance: false
    });
    b.on('error', (e) =>
      console.error(JSON.stringify({ level: 'error', msg: 'pg-boss', error: String(e) }))
    );
    await b.start();
    boss[role] = b;
  }
  return boss[role]!;
}

export async function scheduleRecurring(
  role: Role,
  queue: QueueName,
  cron: string,
  payload: object,
  key: string,
  tz?: string
): Promise<void> {
  const b = await getBoss(role);
  await b.schedule(queue, cron, payload, { key, ...(tz ? { tz } : {}) });
}

export async function stopJobs(): Promise<void> {
  for (const role of Object.keys(boss) as Role[]) {
    await boss[role]?.stop({ graceful: true, close: true });
    delete boss[role];
  }
}

/** Turns pg-boss's `$1`-style statement into a Drizzle query so it can run inside our transaction. */
function toDrizzle(text: string, values: unknown[] = []): SQL {
  const parts = text.split(/\$(\d+)/);
  const chunks: SQL[] = [];
  parts.forEach((part, i) => {
    chunks.push(i % 2 === 0 ? sql.raw(part) : sql`${values[Number(part) - 1] as never}`);
  });
  return sql.join(chunks, sql.raw(''));
}

/** Lets pg-boss write in the caller's transaction, so a job is queued only if the data commits. */
export function txAdapter(tx: Tx): IDatabase {
  return {
    executeSql: async (text, values) => {
      const rows = (await tx.execute(toDrizzle(text, values))) as unknown as Record<
        string,
        unknown
      >[];
      return { rows: Array.from(rows) };
    }
  };
}

export type EnqueueOptions = Omit<SendOptions, 'db'> & { tx?: Tx };

/**
 * Queues a job. With `tx`, the insert joins that transaction (the event contract: no separate
 * outbox). Returns the job id, or null when a singletonKey already holds the slot (a duplicate).
 */
export async function enqueue<T extends object>(
  queue: QueueName | (string & {}),
  payload: T,
  opts: EnqueueOptions = {}
): Promise<string | null> {
  const { tx, ...rest } = opts;
  const b = await getBoss('app');
  // SPEC-O1: ids only. Stripped again by registerWorker before the handler sees the payload.
  const ctx = currentRun();
  const tagged = ctx
    ? { ...payload, _corr: ctx.correlationId, ...(ctx.runId ? { _run: ctx.runId } : {}) }
    : payload;
  return b.send(queue, tagged, tx ? { ...rest, db: txAdapter(tx) } : rest);
}

/**
 * SPEC-O1-A11. Splits the correlation metadata that `enqueue` adds (`_corr`, `_run`) from the job's own
 * payload. Handlers only ever get `data`, so the two keys never reach them or their payload types.
 */
export function stripRunMeta(payload: Record<string, unknown> | null | undefined): {
  corr: unknown;
  run: unknown;
  data: Record<string, unknown>;
} {
  const { _corr, _run, ...data } = payload ?? {};
  return { corr: _corr, run: _run, data };
}

/**
 * Registers a handler on the worker. A thrown error fails the attempt; the queue's retry policy
 * (exponential backoff) decides what happens next. Log ids only, never payloads.
 */
export async function registerWorker<T extends object>(
  queue: QueueName | (string & {}),
  handler: JobHandler<T>,
  opts: { pollingIntervalSeconds?: number } = {}
): Promise<void> {
  const b = await getBoss('worker');
  await b.work<T>(
    queue,
    { batchSize: 1, pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 },
    async ([job]) => {
      if (!job) return;
      const configured = queue in QUEUES ? QUEUES[queue as QueueName].retryLimit : undefined;
      const limit = typeof configured === 'number' ? configured : 6;
      const { corr: _corr, data: clean } = stripRunMeta(job.data as Record<string, unknown>);
      const data = clean as T;
      const tenant = (clean as { tenantId?: unknown }).tenantId;
      try {
        await withRun(
          {
            kind: `job.${queue}`,
            source: 'job',
            externalRef: job.id,
            triggerRef: queue,
            attempt: job.retryCount + 1,
            willRetry: job.retryCount + 1 < limit,
            correlationId: isCorrelationId(_corr) ? _corr : undefined,
            tenantId: isCorrelationId(tenant) ? tenant : null
          },
          async (run) => {
            await run.step('handler', () =>
              handler(data, {
                jobId: job.id,
                retryCount: job.retryCount,
                retryLimit: limit
              })
            );
          }
        );
      } catch (error) {
        if (job.retryCount + 1 >= limit) {
          try {
            const { noteExhaustedJob } = await import('../admin/alerts');
            await noteExhaustedJob({ queue, error, payload: job.data });
          } catch (alertError) {
            console.error(
              JSON.stringify({
                level: 'error',
                msg: 'failed-job alert was not recorded',
                queue,
                error: alertError instanceof Error ? alertError.name : 'unknown'
              })
            );
          }
        }
        console.error(
          JSON.stringify({
            level: 'error',
            msg: 'job failed',
            queue,
            jobId: job.id,
            retryCount: job.retryCount,
            error: error instanceof Error ? error.message : 'unknown'
          })
        );
        throw error;
      }
    }
  );
}
