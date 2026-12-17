import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { runs, runSteps } from '../db/schema';
import { AppError } from '../errors';
import { resolveKind } from '../runs/kinds';
import { parseInput } from '../validation';

// SPEC-4-10 (T4-C2): a connection reads its client's run log. Client-safe kinds only, the same rows a
// client sees on the Runs page. The service role is `system`, so the filter is applied here as well as
// by the runs RLS policy for client roles.

export const serviceRunsQuerySchema = z.object({
  status: z.enum(['running', 'ok', 'failed', 'retrying', 'skipped']).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

const runColumns = {
  id: runs.id,
  kind: runs.kind,
  source: runs.source,
  status: runs.status,
  startedAt: runs.startedAt,
  endedAt: runs.endedAt,
  costCents: runs.costCents,
  error: runs.error,
  recipeKey: runs.recipeKey
};

const label = (kind: string) => resolveKind(kind)?.label ?? kind;

export async function listServiceRuns(tx: Tx, raw: Record<string, unknown>) {
  const q = parseInput(serviceRunsQuerySchema, raw);
  const rows = await tx
    .select(runColumns)
    .from(runs)
    .where(
      and(
        eq(runs.clientSafe, true),
        q.status ? eq(runs.status, q.status) : undefined,
        q.before ? lt(runs.startedAt, q.before) : undefined
      )
    )
    .orderBy(desc(runs.startedAt))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit).map((r) => ({ ...r, label: label(r.kind) }));
  const last = page.at(-1);
  return { rows: page, nextCursor: rows.length > q.limit && last ? last.startedAt : null };
}

export async function getServiceRun(tx: Tx, rawId: string) {
  const id = parseInput(z.uuid(), rawId);
  const [run] = await tx
    .select(runColumns)
    .from(runs)
    .where(and(eq(runs.id, id), eq(runs.clientSafe, true)))
    .limit(1);
  if (!run) throw new AppError('NOT_FOUND');
  const steps = await tx
    .select({
      seq: runSteps.seq,
      attempt: runSteps.attempt,
      name: runSteps.name,
      status: runSteps.status,
      startedAt: runSteps.startedAt,
      endedAt: runSteps.endedAt,
      error: runSteps.error
    })
    .from(runSteps)
    .where(eq(runSteps.runId, id))
    .orderBy(asc(runSteps.attempt), asc(runSteps.seq));
  return { run: { ...run, label: label(run.kind) }, steps };
}
