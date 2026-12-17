import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { approvals, evalReports, recipeApprovals } from '../db/schema';
import {
  withPlatform,
  withTenant,
  type PlatformContext,
  type TenantContextInput
} from '../tenancy';
import { currentModel } from './evals';
import { AGENT_RECIPES, getAgentRecipe, promptHash } from './recipes';
import { getAgentRunDetail, listAgentRuns } from './service';

// SPEC-4-07 section 10 (the client's AI runs) and SPEC-4-09 section 10 (Recipe quality). Read views
// only. Step and run text can hold customer words; screens show it as text, never as instructions.

export const recipeLabel = (key: string) => getAgentRecipe(key)?.label ?? key;

/** The business's own agent runs, newest first. */
export async function listClientAgentRuns(ctx: TenantContextInput, opts: { db?: Db } = {}) {
  return withTenant(ctx, (tx) => listAgentRuns(tx, { limit: 50 }), opts);
}

/** One run with its steps and, while it waits, the checkpoint a person must decide. */
export async function getClientAgentRun(
  ctx: TenantContextInput,
  id: string,
  opts: { db?: Db } = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      const detail = await getAgentRunDetail(tx, id);
      const [checkpoint] = await tx
        .select({
          kind: approvals.kind,
          summary: approvals.summary,
          requiredRole: approvals.requiredRole,
          expiresAt: approvals.expiresAt
        })
        .from(approvals)
        .where(and(eq(approvals.agentRunId, id), eq(approvals.status, 'pending')))
        .orderBy(desc(approvals.createdAt))
        .limit(1);
      return { ...detail, checkpoint: checkpoint ?? null };
    },
    opts
  );
}

export type RecipeQualityReport = {
  id: string;
  model: string;
  rate: number;
  threshold: number;
  total: number;
  passed: number;
  passedThreshold: boolean;
  complete: boolean;
  current: boolean;
  failed: { id: string; reasons: string[] }[];
  createdAt: string;
};

export type RecipeQualityRow = {
  key: string;
  version: number;
  label: string;
  model: string | null;
  approval:
    | { state: 'approved'; reportId: string; at: string }
    | { state: 'revoked'; at: string }
    | { state: 'none' };
  reports: RecipeQualityReport[];
};

/** Every recipe version in code, its current model, its approval and its eval reports. */
export async function recipeQualityView(
  ctx: PlatformContext,
  opts: { db?: Db } = {}
): Promise<RecipeQualityRow[]> {
  return withPlatform(
    ctx,
    async (tx) => {
      const out: RecipeQualityRow[] = [];
      for (const recipe of Object.values(AGENT_RECIPES)) {
        const model = currentModel(recipe);
        const hash = model ? promptHash(recipe, model) : null;
        const reports = await tx
          .select()
          .from(evalReports)
          .where(
            and(
              eq(evalReports.recipeKey, recipe.key),
              eq(evalReports.recipeVersion, recipe.version)
            )
          )
          .orderBy(desc(evalReports.createdAt))
          .limit(10);
        const [latest] = await tx
          .select()
          .from(recipeApprovals)
          .where(
            and(
              eq(recipeApprovals.recipeKey, recipe.key),
              eq(recipeApprovals.recipeVersion, recipe.version)
            )
          )
          .orderBy(desc(recipeApprovals.approvedAt))
          .limit(1);
        out.push({
          key: recipe.key,
          version: recipe.version,
          label: recipe.label,
          model,
          approval: !latest
            ? { state: 'none' }
            : latest.revokedAt
              ? { state: 'revoked', at: latest.revokedAt }
              : { state: 'approved', reportId: latest.evalReportId, at: latest.approvedAt },
          reports: reports.map((r) => ({
            id: r.id,
            model: r.model,
            rate: Number(r.rate),
            threshold: Number(r.threshold),
            total: r.total,
            passed: r.passed,
            passedThreshold: r.passedThreshold,
            complete: r.status === 'complete',
            current: hash !== null && r.promptHash === hash,
            failed: (Array.isArray(r.results) ? r.results : [])
              .filter(
                (x): x is { id: unknown; pass: unknown; reasons?: unknown } =>
                  typeof x === 'object' && x !== null
              )
              .filter((x) => x.pass === false)
              .map((x) => ({
                id: String(x.id),
                reasons: Array.isArray(x.reasons) ? x.reasons.map(String) : []
              })),
            createdAt: r.createdAt
          }))
        });
      }
      return out;
    },
    opts
  );
}
