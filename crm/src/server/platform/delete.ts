import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { getStorage, type StorageAdapter } from '../adapters/storage';
import { getDb, getWorkerDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { AppError, RateLimitedError } from '../errors';
import { emitEvent } from '../events';
import { enqueue, registerWorker } from '../jobs';
import { consumeRateLimit } from '../security/rate-limit';
import { withPlatform, withSystem, type PlatformContext } from '../tenancy';

// SPEC-7-08 sections 5, 7 and 8: guarded tenant deletion. Never automatic: an admin asks, every
// pre-condition must hold, TENANT_DELETE_ENABLED must be on, and the job then deletes the storage
// prefix and one table per step. Turning the flag off stops the job before its next step (FLAG_OFF).

export const DELETE_CODES = [
  'FLAG_OFF',
  'PROTECTED',
  'LEGAL_HOLD',
  'NOT_OFFBOARDED',
  'DUE_DATE_NOT_REACHED',
  'RECORDINGS_WAIVER_MISSING',
  'NO_GOOD_BACKUP',
  'EXPORT_NOT_DOWNLOADED',
  'ACTIVE_JOBS',
  'OPEN_REQUEST',
  'ALREADY_RUNNING',
  'NOT_FAILED'
] as const;
export type DeleteCode = (typeof DELETE_CODES)[number];

export type DeletionChecks = {
  NOT_PROTECTED: boolean;
  NO_LEGAL_HOLD: boolean;
  OFFBOARDED: boolean;
  DUE_DATE_REACHED: boolean;
  GOOD_BACKUP: boolean;
  EXPORT_DOWNLOADED: boolean;
  lastGoodBackupAt: string | null;
};

export type DeletionRequest = {
  id: string;
  status: string;
  step: number;
  requestedAt: string;
  finishedAt: string | null;
  errorCode: string | null;
  rowCounts: Record<string, number> | null;
};

type Options = { db?: Db; now?: Date };

/** The request rule: 2 per day per staff user (spec section 5). */
const DELETE_REQUEST_RULE = {
  name: 'tenant_delete_request',
  limit: 2,
  windowSeconds: 86_400
};

function pgError(err: unknown): { code?: string; message: string } {
  const e = err as {
    code?: string;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  return {
    code: e.cause?.code ?? e.code,
    message: String(e.cause?.message ?? e.message ?? '')
  };
}

function mapError(err: unknown): never {
  const { code, message } = pgError(err);
  if (code === 'P0002') throw new AppError('NOT_FOUND');
  if (code === '42501') throw new AppError('FORBIDDEN');
  if (code === '22023')
    throw new AppError('VALIDATION_FAILED', {
      message: message.includes('phrase')
        ? 'Type DELETE and the slug exactly.'
        : 'The slug does not match this client.',
      fieldErrors: message.includes('phrase')
        ? { phrase: ['MISMATCH'] }
        : { slug: ['SLUG_MISMATCH'] }
    });
  if (code === '55000' && (DELETE_CODES as readonly string[]).includes(message))
    throw new AppError('CONFLICT', {
      message,
      fieldErrors: { reason: [message] }
    });
  throw err;
}

const uuid = z.uuid();

export async function deletionChecks(
  ctx: PlatformContext,
  tenantId: string,
  opts: Options = {}
): Promise<DeletionChecks> {
  if (!uuid.safeParse(tenantId).success) throw new AppError('NOT_FOUND');
  try {
    const [row] = (await withPlatform(
      ctx,
      (tx) => tx.execute(sql`select platform_deletion_checks(${tenantId}::uuid) as c`),
      { db: opts.db }
    )) as unknown as { c: Record<string, unknown> }[];
    const c = row!.c;
    return {
      NOT_PROTECTED: c.NOT_PROTECTED === true,
      NO_LEGAL_HOLD: c.NO_LEGAL_HOLD === true,
      OFFBOARDED: c.OFFBOARDED === true,
      DUE_DATE_REACHED: c.DUE_DATE_REACHED === true,
      GOOD_BACKUP: c.GOOD_BACKUP === true,
      EXPORT_DOWNLOADED: c.EXPORT_DOWNLOADED === true,
      lastGoodBackupAt: c.last_good_backup_at ? String(c.last_good_backup_at) : null
    };
  } catch (err) {
    mapError(err);
  }
}

export async function listDeletionRequests(
  ctx: PlatformContext,
  tenantId: string,
  opts: Options = {}
): Promise<DeletionRequest[]> {
  if (!uuid.safeParse(tenantId).success) throw new AppError('NOT_FOUND');
  const rows = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select * from platform_deletion_requests(${tenantId}::uuid)`),
    { db: opts.db }
  )) as unknown as Record<string, unknown>[];
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  return rows.map((r) => ({
    id: String(r.id),
    status: String(r.status),
    step: Number(r.step),
    requestedAt: iso(r.requested_at)!,
    finishedAt: iso(r.finished_at),
    errorCode: r.error_code == null ? null : String(r.error_code),
    rowCounts: (r.row_counts as Record<string, number> | null) ?? null
  }));
}

/** Queued, waiting or running jobs that carry this tenant (the ACTIVE_JOBS pre-condition). */
async function hasActiveJobs(db: Db, tenantId: string): Promise<boolean> {
  try {
    const [row] = (await db.execute(sql`
      select exists (select 1 from pgboss.job
        where data->>'tenantId' = ${tenantId} and state in ('created', 'retry', 'active')) as busy`)) as unknown as {
      busy: boolean;
    }[];
    return row!.busy === true;
  } catch {
    // The queue could not be read: treat it as busy, so a deletion never starts on a guess.
    return true;
  }
}

export type DeletionInput = {
  slug: string;
  phrase: string;
  waiverNote: string;
};

/** Opens a deletion request and queues the job (spec section 5). Admin only, flag on, every check. */
export async function requestTenantDeletion(
  ctx: PlatformContext,
  tenantId: string,
  input: DeletionInput,
  opts: Options = {}
): Promise<{ requestId: string }> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  if (!uuid.safeParse(tenantId).success) throw new AppError('NOT_FOUND');
  if (!getEnv().TENANT_DELETE_ENABLED)
    throw new AppError('CONFLICT', {
      message: 'FLAG_OFF',
      fieldErrors: { reason: ['FLAG_OFF'] }
    });
  const db = opts.db ?? getDb();
  const hit = await consumeRateLimit(
    db,
    DELETE_REQUEST_RULE,
    `tenant-delete:${ctx.userId}`,
    opts.now
  );
  if (!hit.allowed) throw new RateLimitedError(hit.retryAfterSeconds);
  const busy = await hasActiveJobs(db, tenantId);
  try {
    return await withPlatform(
      ctx,
      async (tx) => {
        const [row] = (await tx.execute(
          sql`select platform_request_tenant_deletion(${tenantId}::uuid, ${input.slug.trim()},
            ${input.phrase.trim()}, ${input.waiverNote}, ${busy}) as id`
        )) as unknown as { id: string }[];
        const requestId = row!.id;
        await emitEvent(tx, {
          name: 'tenant.delete_requested',
          tenantId,
          actor: { type: 'user', id: ctx.userId },
          payload: { requestId }
        });
        await enqueue(
          'tenant.delete',
          { requestId },
          { singletonKey: `tenant-delete:${requestId}`, tx }
        );
        return { requestId };
      },
      { db }
    );
  } catch (err) {
    mapError(err);
  }
}

export async function cancelTenantDeletion(
  ctx: PlatformContext,
  requestId: string,
  opts: Options = {}
): Promise<{ status: string }> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  if (!uuid.safeParse(requestId).success) throw new AppError('NOT_FOUND');
  try {
    const [row] = (await withPlatform(
      ctx,
      (tx) => tx.execute(sql`select platform_cancel_tenant_deletion(${requestId}::uuid) as status`),
      { db: opts.db }
    )) as unknown as { status: string }[];
    return { status: row!.status };
  } catch (err) {
    mapError(err);
  }
}

/** A person decides to resume a failed request; the job picks up at the step it stopped on. */
export async function resumeTenantDeletion(
  ctx: PlatformContext,
  requestId: string,
  opts: Options = {}
): Promise<void> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  if (!uuid.safeParse(requestId).success) throw new AppError('NOT_FOUND');
  if (!getEnv().TENANT_DELETE_ENABLED)
    throw new AppError('CONFLICT', {
      message: 'FLAG_OFF',
      fieldErrors: { reason: ['FLAG_OFF'] }
    });
  try {
    await withPlatform(
      ctx,
      async (tx) => {
        await tx.execute(sql`select platform_resume_tenant_deletion(${requestId}::uuid)`);
        await enqueue(
          'tenant.delete',
          { requestId },
          { singletonKey: `tenant-delete:${requestId}`, tx }
        );
      },
      { db: opts.db }
    );
  } catch (err) {
    mapError(err);
  }
}

type RunDeps = {
  db?: Db;
  storage?: StorageAdapter | null;
  /** Test hook: stop after this many table steps, as a crash would (A11). */
  maxSteps?: number;
};

async function state(db: Db, requestId: string) {
  const [row] = (await withSystem(
    (tx) => tx.execute(sql`select * from platform_delete_state(${requestId}::uuid)`),
    { db }
  )) as unknown as { tenant_id: string; status: string; step: number; synthetic?: boolean }[];
  return row
    ? {
        tenantId: row.tenant_id,
        status: row.status,
        step: Number(row.step),
        synthetic: row.synthetic === true
      }
    : null;
}

/** Removes every object under the tenant's prefix, page by page. Not found counts as removed. */
async function deletePrefix(storage: StorageAdapter, tenantId: string): Promise<number> {
  if (!storage.list) throw new Error('STORAGE_LIST_UNAVAILABLE');
  let removed = 0;
  for (let page = 0; page < 10_000; page += 1) {
    const objects = await storage.list(`${tenantId}/`);
    if (objects.length === 0) return removed;
    for (const object of objects.slice(0, 1000)) {
      await storage.remove(object.key);
      removed += 1;
    }
  }
  throw new Error('STORAGE_PREFIX_NOT_EMPTY');
}

/**
 * Runs the deletion from where it stands: storage prefix first (step 0 to 1), then one table per call,
 * then the tenant row. Each step is its own transaction, so a crash resumes at the next step (A11).
 */
export async function runTenantDeletion(
  requestId: string,
  deps: RunDeps = {}
): Promise<{ status: string; step: number }> {
  const db = deps.db ?? getWorkerDb();
  let tableSteps = 0;
  for (;;) {
    const now = await state(db, requestId);
    if (!now) throw new AppError('NOT_FOUND');
    if (now.status === 'done' || now.status === 'cancelled' || now.status === 'failed')
      return { status: now.status, step: now.step };
    // A synthetic load-test client (SPEC-7-10 section 12) is not held by the flag: its request can only be
    // opened by the load-test CLI, for a loadtest- client, after the staging guard has passed.
    if (!now.synthetic && !getEnv().TENANT_DELETE_ENABLED) {
      await withSystem(
        (tx) => tx.execute(sql`select platform_delete_fail(${requestId}::uuid, 'FLAG_OFF')`),
        {
          db
        }
      );
      return { status: 'failed', step: now.step };
    }
    if (now.step === 0) {
      const storage = deps.storage === undefined ? getStorage() : deps.storage;
      const removed = storage ? await deletePrefix(storage, now.tenantId) : 0;
      await withSystem(
        (tx) =>
          tx.execute(sql`select platform_delete_storage_done(${requestId}::uuid, ${removed}::int)`),
        { db }
      );
      continue;
    }
    if (deps.maxSteps !== undefined && tableSteps >= deps.maxSteps)
      return { status: now.status, step: now.step };
    const [row] = (await withSystem(
      (tx) => tx.execute(sql`select * from platform_delete_step(${requestId}::uuid)`),
      { db }
    )) as unknown as {
      status: string;
      step: number;
      table_name: string | null;
    }[];
    tableSteps += 1;
    if (row!.status === 'done') {
      await withSystem(
        (tx) =>
          emitEvent(tx, {
            name: 'tenant.deleted',
            tenantId: now.tenantId,
            actor: { type: 'system' },
            payload: { requestId }
          }),
        { db }
      );
      return { status: 'done', step: Number(row!.step) };
    }
  }
}

export async function registerTenantDeleteWorker(): Promise<void> {
  await registerWorker('tenant.delete', async (data: { requestId: string }, ctx) => {
    const db = getWorkerDb();
    try {
      await runTenantDeletion(data.requestId, { db });
    } catch (err) {
      // No automatic retry after 3: the request is marked failed and a person decides (section 7).
      if (ctx.retryCount + 1 >= ctx.retryLimit) {
        const code = /STORAGE|R2|denied/i.test(String((err as Error).message))
          ? 'R2_DENIED'
          : 'STEP_FAILED';
        await withSystem(
          async (tx) => {
            const [row] = (await tx.execute(
              sql`select tenant_id from platform_delete_state(${data.requestId}::uuid)`
            )) as unknown as { tenant_id: string }[];
            await tx.execute(sql`select platform_delete_fail(${data.requestId}::uuid, ${code})`);
            if (row)
              await emitEvent(tx, {
                name: 'tenant.delete_failed',
                tenantId: row.tenant_id,
                actor: { type: 'system' },
                payload: { requestId: data.requestId, errorCode: code }
              });
            await tx.execute(
              sql`select record_staff_notification('ops_alert', 'Client deletion stopped',
                ${`A client deletion stopped with ${code}. Nothing more is deleted until a person resumes or cancels it.`},
                '/admin/clients/health', ${`tenant-delete:${data.requestId}`})`
            );
          },
          { db }
        );
      }
      throw err;
    }
  });
}

export { DELETE_REQUEST_RULE };
