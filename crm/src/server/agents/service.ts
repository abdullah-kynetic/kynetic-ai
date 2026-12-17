import { and, asc, desc, eq, lt } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../db/client';
import { agentRuns, agentSteps, evalReports } from '../db/schema';
import { AppError } from '../errors';
import { withPlatform, type PlatformContext } from '../tenancy';
import { parseInput } from '../validation';

// SPEC-4-10 (T4-C2): read views of agent runs for the service API and MCP. Inputs, outputs and step
// text can hold customer text, so callers mark them as data, never instructions.

export const agentRunsQuerySchema = z.object({
  status: z
    .enum(['running', 'awaiting_approval', 'done', 'failed', 'cancelled', 'capped', 'timed_out'])
    .optional(),
  recipe: z.string().trim().min(1).max(64).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

const runColumns = {
  id: agentRuns.id,
  recipeKey: agentRuns.recipeKey,
  recipeVersion: agentRuns.recipeVersion,
  status: agentRuns.status,
  stepsUsed: agentRuns.stepsUsed,
  maxSteps: agentRuns.maxSteps,
  costMicros: agentRuns.costMicros,
  startedAt: agentRuns.startedAt,
  endedAt: agentRuns.endedAt,
  errorCode: agentRuns.errorCode
};

export async function listAgentRuns(tx: Tx, raw: Record<string, unknown>) {
  const q = parseInput(agentRunsQuerySchema, raw);
  const rows = await tx
    .select(runColumns)
    .from(agentRuns)
    .where(
      and(
        q.status ? eq(agentRuns.status, q.status) : undefined,
        q.recipe ? eq(agentRuns.recipeKey, q.recipe) : undefined,
        q.before ? lt(agentRuns.startedAt, q.before) : undefined
      )
    )
    .orderBy(desc(agentRuns.startedAt))
    .limit(q.limit + 1);
  const page = rows.slice(0, q.limit);
  const last = page.at(-1);
  return {
    rows: page,
    nextCursor: rows.length > q.limit && last ? String(last.startedAt) : null
  };
}

export async function getAgentRunDetail(tx: Tx, rawId: string) {
  const id = parseInput(z.uuid(), rawId);
  const [run] = await tx
    .select({ ...runColumns, inputs: agentRuns.inputs, output: agentRuns.output })
    .from(agentRuns)
    .where(eq(agentRuns.id, id))
    .limit(1);
  if (!run) throw new AppError('NOT_FOUND');
  const steps = await tx
    .select({
      seq: agentSteps.seq,
      kind: agentSteps.kind,
      toolSlug: agentSteps.toolSlug,
      status: agentSteps.status,
      reason: agentSteps.reason,
      output: agentSteps.output,
      createdAt: agentSteps.createdAt
    })
    .from(agentSteps)
    .where(eq(agentSteps.agentRunId, id))
    .orderBy(asc(agentSteps.seq));
  return { run, steps };
}

export const evalReportsQuerySchema = z.object({
  recipe: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25)
});

/** Platform view: eval reports across every recipe (no tenant data in them). */
export async function listEvalReports(
  ctx: PlatformContext,
  raw: Record<string, unknown>,
  opts: { db?: Db } = {}
) {
  const q = parseInput(evalReportsQuerySchema, raw);
  return withPlatform(
    ctx,
    (tx) =>
      tx
        .select({
          id: evalReports.id,
          recipeKey: evalReports.recipeKey,
          recipeVersion: evalReports.recipeVersion,
          model: evalReports.model,
          setVersion: evalReports.setVersion,
          total: evalReports.total,
          passed: evalReports.passed,
          rate: evalReports.rate,
          status: evalReports.status,
          createdAt: evalReports.createdAt
        })
        .from(evalReports)
        .where(q.recipe ? eq(evalReports.recipeKey, q.recipe) : undefined)
        .orderBy(desc(evalReports.createdAt))
        .limit(q.limit),
    opts
  );
}
