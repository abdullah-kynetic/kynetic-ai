import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { getWorkerDb, type Db } from '../db/client';
import { runLinks, runs, runSteps } from '../db/schema';
import { sql } from 'drizzle-orm';
import { resolveKind } from './kinds';
import { redact, redactError } from './redact';

export { redact, redactError } from './redact';

export type RunContext = { correlationId: string; runId?: string; tenantId?: string | null };
const als = new AsyncLocalStorage<RunContext>();

export function currentRun(): RunContext | undefined {
  return als.getStore();
}
export function currentCorrelationId(): string | undefined {
  return als.getStore()?.correlationId;
}

export type RunInput = {
  kind: string;
  source: 'webhook' | 'job' | 'user' | 'api' | 'schedule' | 'n8n';
  tenantId?: string | null;
  entity?: { type: string; id: string };
  triggerRef?: string;
  externalRef?: string;
  correlationId?: string;
  attempt?: number;
  /** Retries still left after this attempt: true means a failure is `retrying`, not `failed`. */
  willRetry?: boolean;
  db?: Db;
};

type Link = {
  type: string;
  id: string;
  relation: 'caused' | 'read' | 'created' | 'updated' | 'blocked';
};
type Step = typeof runSteps.$inferInsert;

export type RunHandle = {
  id: string;
  correlationId: string;
  step<T>(name: string, fn: () => Promise<T>, input?: unknown): Promise<T>;
  link(type: string, id: string, relation: Link['relation']): void;
  addCost(cents: number): void;
};

let recorderErrors = 0;
export const recorderErrorCount = () => recorderErrors;

function enabled(): boolean {
  return process.env.RUN_RECORDER_ENABLED !== 'false';
}
function swallow(): void {
  recorderErrors += 1;
  console.error(JSON.stringify({ level: 'error', msg: 'run recorder failed' }));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isCorrelationId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/**
 * Records one traced unit of work. Bookkeeping never throws into the caller: a recorder failure is
 * counted and the business work continues. A thrown error from `fn` is recorded and rethrown.
 */
export async function withRun<T>(input: RunInput, fn: (run: RunHandle) => Promise<T>): Promise<T> {
  const parent = als.getStore();
  const correlationId = input.correlationId ?? parent?.correlationId ?? randomUUID();
  const tenantId = input.tenantId ?? parent?.tenantId ?? null;
  const def = resolveKind(input.kind);
  if (!def) throw new Error(`Unregistered run kind ${input.kind}`);
  const attempt = input.attempt ?? 1;
  const db = input.db ?? getWorkerDb();

  let runId: string | undefined;
  const steps: Step[] = [];
  const links: Link[] = [];
  let cost = 0;
  let seq = 0;
  const started = performance.now();
  void started;

  const flush = async () => {
    if (!runId || steps.length === 0) return;
    const batch = steps.splice(0, steps.length);
    try {
      await db.insert(runSteps).values(batch);
    } catch {
      swallow();
    }
  };

  if (enabled()) {
    try {
      const [row] = await db
        .insert(runs)
        .values({
          tenantId,
          kind: input.kind,
          source: input.source,
          triggerRef: input.triggerRef ?? null,
          externalRef: input.externalRef ?? null,
          parentRunId: parent?.runId ?? null,
          correlationId,
          entityType: input.entity?.type ?? null,
          entityId: input.entity?.id ?? null,
          attempt,
          replayable: def.replayable,
          clientSafe: def.clientSafe
        })
        .onConflictDoUpdate({
          target: [runs.kind, runs.externalRef],
          targetWhere: sql`external_ref is not null`,
          set: { status: 'running', attempt, endedAt: null, error: null }
        })
        .returning({ id: runs.id });
      runId = row?.id;
    } catch {
      swallow();
    }
  }

  const handle: RunHandle = {
    id: runId ?? '',
    correlationId,
    async step(name, stepFn, stepInput) {
      const t0 = new Date().toISOString();
      const n = ++seq;
      const base = { runId: runId as string, tenantId, seq: n, name, attempt, startedAt: t0 };
      const payloads = process.env.RUN_STEP_PAYLOADS !== 'off';
      try {
        const value = await stepFn();
        if (runId)
          steps.push({
            ...base,
            status: 'ok',
            endedAt: new Date().toISOString(),
            input: payloads && stepInput !== undefined ? (redact(stepInput) as never) : null,
            output: payloads && value !== undefined ? (redact(value) as never) : null
          });
        if (steps.length >= 20) await flush();
        return value;
      } catch (e) {
        if (runId)
          steps.push({
            ...base,
            status: 'failed',
            endedAt: new Date().toISOString(),
            input: payloads && stepInput !== undefined ? (redact(stepInput) as never) : null,
            error: redactError(e)
          });
        throw e;
      }
    },
    link(type, id, relation) {
      links.push({ type, id, relation });
    },
    addCost(cents) {
      cost += Math.max(0, Math.round(cents));
    }
  };

  const finish = async (status: 'ok' | 'failed' | 'retrying', error?: unknown) => {
    if (!runId) return;
    try {
      await flush();
      if (links.length)
        await db
          .insert(runLinks)
          .values(
            links.map((l) => ({
              runId: runId as string,
              tenantId,
              entityType: l.type,
              entityId: l.id,
              relation: l.relation
            }))
          )
          .onConflictDoNothing();
      await db
        .update(runs)
        .set({
          status,
          endedAt: new Date().toISOString(),
          costCents: cost,
          ...(error !== undefined ? { error: redactError(error) } : {})
        })
        .where(sql`${runs.id} = ${runId}`);
    } catch {
      swallow();
    }
  };

  return als.run({ correlationId, runId, tenantId }, async () => {
    try {
      const result = await fn(handle);
      await finish('ok');
      return result;
    } catch (e) {
      await finish(input.willRetry ? 'retrying' : 'failed', e);
      throw e;
    }
  });
}

/** Restores a correlation context captured earlier (jobs, event subscribers). */
export function withCorrelation<T>(ctx: RunContext, fn: () => Promise<T>): Promise<T> {
  return als.run(ctx, fn);
}
