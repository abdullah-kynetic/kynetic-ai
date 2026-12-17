import { and, desc, eq, isNull } from 'drizzle-orm';
import { resolveTaskConfig } from '@/config/llm-models';
import type { Db, Tx } from '../db/client';
import { evalReports, recipeApprovals } from '../db/schema';
import { getEnv } from '../env';
import { EVAL_PASS_RATE } from '../llm/evals';
import { withPlatform, withSystem, type PlatformContext } from '../tenancy';
import type { AgentEvalResult } from './eval-runner';
import { getAgentRecipe, promptHash, type AgentRecipe } from './recipes';

// SPEC-4-09. An eval report is stored per recipe version, model and prompt hash. A Kynetic admin
// approves a version against one report; the approval holds only while the report's prompt hash is
// the hash the recipe has now (a prompt, tool or model change voids it).

export class RecipeApprovalError extends Error {
  constructor(
    readonly code:
      | 'unknown_recipe'
      | 'report_mismatch'
      | 'below_threshold'
      | 'stale_report'
      | 'not_found',
    message: string
  ) {
    super(message);
    this.name = 'RecipeApprovalError';
  }
}

/** The model the recipe would use now, or null when none is chosen. */
export function currentModel(recipe: AgentRecipe): string | null {
  try {
    return resolveTaskConfig(recipe.task, getEnv().LLM_MODELS).model;
  } catch {
    return null;
  }
}

/**
 * Stores a finished eval run. `ctx` is the platform admin who ran it, or `system` for the CLI. An
 * incomplete run (a case errored or was skipped) is stored as such and can never be approved.
 */
export async function recordEvalReport(
  ctx: PlatformContext | 'system',
  input: {
    recipe: AgentRecipe;
    model: string;
    result: AgentEvalResult;
    complete?: boolean;
  },
  opts: { db?: Db } = {}
) {
  const threshold = EVAL_PASS_RATE[input.recipe.task];
  const row = {
    recipeKey: input.recipe.key,
    recipeVersion: input.recipe.version,
    model: input.model,
    promptHash: promptHash(input.recipe, input.model),
    setVersion: input.recipe.evalSet.setVersion,
    total: input.result.total,
    passed: input.result.passed,
    rate: input.result.rate.toFixed(4),
    threshold: threshold.toFixed(4),
    passedThreshold: input.result.total > 0 && input.result.rate >= threshold,
    status: input.complete === false ? 'incomplete' : 'complete',
    results: input.result.results.map((r) => ({ id: r.id, pass: r.pass, reasons: r.reasons })),
    createdBy: ctx === 'system' ? null : ctx.userId
  };
  const write = async (tx: Tx) => {
    const [saved] = await tx.insert(evalReports).values(row).returning();
    return saved!;
  };
  return ctx === 'system' ? withSystem(write, opts) : withPlatform(ctx, write, opts);
}

/** SPEC-4-09-A1. A Kynetic admin approves one recipe version against a passing, current report. */
export async function approveRecipeVersion(
  ctx: PlatformContext,
  input: { recipeKey: string; recipeVersion: number; evalReportId: string },
  opts: { db?: Db } = {}
) {
  const recipe = getAgentRecipe(input.recipeKey);
  if (!recipe || recipe.version !== input.recipeVersion) {
    throw new RecipeApprovalError('unknown_recipe', 'No such recipe version.');
  }
  return withPlatform(
    ctx,
    async (tx) => {
      const [report] = await tx
        .select()
        .from(evalReports)
        .where(eq(evalReports.id, input.evalReportId))
        .limit(1);
      if (!report) throw new RecipeApprovalError('not_found', 'No such eval report.');
      if (report.recipeKey !== recipe.key || report.recipeVersion !== recipe.version) {
        throw new RecipeApprovalError(
          'report_mismatch',
          'That report is for another recipe version.'
        );
      }
      if (report.status !== 'complete' || !report.passedThreshold) {
        throw new RecipeApprovalError(
          'below_threshold',
          'This version did not pass its evaluation and cannot be approved.'
        );
      }
      const model = currentModel(recipe);
      if (!model || report.promptHash !== promptHash(recipe, model)) {
        throw new RecipeApprovalError(
          'stale_report',
          'The recipe or its model changed since this report. Run the evaluation again.'
        );
      }
      await tx
        .update(recipeApprovals)
        .set({ revokedBy: ctx.userId, revokedAt: new Date().toISOString() })
        .where(
          and(
            eq(recipeApprovals.recipeKey, recipe.key),
            eq(recipeApprovals.recipeVersion, recipe.version),
            isNull(recipeApprovals.revokedAt)
          )
        );
      const [row] = await tx
        .insert(recipeApprovals)
        .values({
          recipeKey: recipe.key,
          recipeVersion: recipe.version,
          evalReportId: report.id,
          approvedBy: ctx.userId
        })
        .returning();
      return row!;
    },
    opts
  );
}

/** Revoking stops new runs of that version at once (SPEC-4-09-A4). */
export async function revokeRecipeApproval(
  ctx: PlatformContext,
  input: { recipeKey: string; recipeVersion: number },
  opts: { db?: Db } = {}
): Promise<number> {
  return withPlatform(
    ctx,
    async (tx) => {
      const rows = await tx
        .update(recipeApprovals)
        .set({ revokedBy: ctx.userId, revokedAt: new Date().toISOString() })
        .where(
          and(
            eq(recipeApprovals.recipeKey, input.recipeKey),
            eq(recipeApprovals.recipeVersion, input.recipeVersion),
            isNull(recipeApprovals.revokedAt)
          )
        )
        .returning({ id: recipeApprovals.id });
      return rows.length;
    },
    opts
  );
}

/**
 * Whether this recipe, as it is now, may run: a live approval whose report was run on the current
 * prompt hash. Reads in the caller's transaction; both tables are readable in any context.
 */
export async function recipeApprovalState(
  tx: Tx,
  recipe: AgentRecipe,
  model: string | null
): Promise<{ approved: boolean; evalReportId: string | null }> {
  const [row] = await tx
    .select({ reportId: evalReports.id, hash: evalReports.promptHash })
    .from(recipeApprovals)
    .innerJoin(evalReports, eq(evalReports.id, recipeApprovals.evalReportId))
    .where(
      and(
        eq(recipeApprovals.recipeKey, recipe.key),
        eq(recipeApprovals.recipeVersion, recipe.version),
        isNull(recipeApprovals.revokedAt)
      )
    )
    .orderBy(desc(recipeApprovals.approvedAt))
    .limit(1);
  if (!row || !model || row.hash !== promptHash(recipe, model)) {
    return { approved: false, evalReportId: null };
  }
  return { approved: true, evalReportId: row.reportId };
}
