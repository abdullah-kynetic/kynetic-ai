import { and, asc, eq, sql } from 'drizzle-orm';
import { approvals } from '../db/schema';
import { agentRuns, agentSteps } from '../db/schema/agents';
import { tenants } from '../db/schema/baseline';
import type { Db, Tx } from '../db/client';
import { getEnv } from '../env';
import { ValidationError } from '../errors';
import { emitEvent } from '../events';
import { enqueue } from '../jobs';
import { runLlmTask, type LlmRunInput, type LlmRunResult } from '../llm';
import { isModuleEnabled } from '../modules';
import { createQuote } from '../quotes/service';
import { requestApproval } from '../approvals';
import { currentCorrelationId } from '../runs';
import { withTenant, type TenantContextInput } from '../tenancy';
import { currentModel, recipeApprovalState } from './evals';
import { driveAgent, type LoopEnd, type LoopStep, type ModelTurn } from './loop';
import type { TranscriptEntry } from './protocol';
import { getAgentRecipe, promptHash } from './recipes';
import { validateRecipe } from './recipes/validate';
import { PORTAL_TOOLS } from './tools';

// SPEC-4-07. Starting, running, pausing and resuming an agent run. The model only ever chooses among
// the recipe's portal tools; acting tools open an approval and the run stops until a person decides.
// Nothing in this folder sends a message (SPEC-4-07-A7).

export type AgentRefusal =
  | 'agents_disabled'
  | 'unknown_recipe'
  | 'invalid_manifest'
  | 'tenant_suspended'
  | 'module_off'
  | 'llm_disabled'
  | 'no_model'
  | 'not_approved';

export class AgentRefusedError extends Error {
  constructor(readonly code: AgentRefusal) {
    super(`The agent run was refused: ${code}`);
    this.name = 'AgentRefusedError';
  }
}

export type AgentDeps = {
  db?: Db;
  now?: () => number;
  /** Run the loop in this call instead of queueing it (tests). */
  inline?: boolean;
  callModel?: (input: LlmRunInput, opts: { db?: Db }) => Promise<LlmRunResult>;
  createQuote?: typeof createQuote;
};

type RunRow = typeof agentRuns.$inferSelect;
const sys = (tenantId: string): TenantContextInput => ({ tenantId, role: 'system' });
const MAX_CONTENT = 4000;

/** SPEC-4-07 section 6. Every check runs before anything is written; a refusal writes nothing. */
export async function startAgentRun(
  ctx: TenantContextInput,
  input: { recipeKey: string; inputs: unknown; idempotencyKey?: string },
  deps: AgentDeps = {}
): Promise<RunRow> {
  const env = getEnv();
  if (!env.AGENTS_ENABLED) throw new AgentRefusedError('agents_disabled');
  const recipe = getAgentRecipe(input.recipeKey);
  if (!recipe) throw new AgentRefusedError('unknown_recipe');
  if (validateRecipe(recipe).length) throw new AgentRefusedError('invalid_manifest');
  const parsed = recipe.inputSchema.safeParse(input.inputs);
  if (!parsed.success) throw new ValidationError({ inputs: ['invalid'] });
  const inputs = Object.fromEntries(
    Object.entries(parsed.data).filter(([k]) => recipe.perception.includes(k))
  );

  const run = await withTenant(
    ctx,
    async (tx) => {
      const [tenant] = await tx
        .select({ status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId))
        .limit(1);
      if (!tenant || tenant.status === 'suspended' || tenant.status === 'offboarded') {
        throw new AgentRefusedError('tenant_suspended');
      }
      if (!(await isModuleEnabled(ctx, recipe.moduleKey, { tx }))) {
        throw new AgentRefusedError('module_off');
      }
      if (!env.LLM_ENABLED) throw new AgentRefusedError('llm_disabled');
      const model = currentModel(recipe);
      if (!model) throw new AgentRefusedError('no_model');
      if (!(await recipeApprovalState(tx, recipe, model)).approved) {
        throw new AgentRefusedError('not_approved');
      }
      if (input.idempotencyKey) {
        const [existing] = await tx
          .select()
          .from(agentRuns)
          .where(eq(agentRuns.idempotencyKey, input.idempotencyKey))
          .limit(1);
        if (existing) return { row: existing, created: false };
      }
      const [row] = await tx
        .insert(agentRuns)
        .values({
          tenantId: ctx.tenantId,
          correlationId: currentCorrelationId() ?? null,
          recipeKey: recipe.key,
          recipeVersion: recipe.version,
          promptHash: promptHash(recipe, model),
          inputs,
          maxSteps: recipe.maxSteps,
          requestedBy: ctx.userId ?? null,
          idempotencyKey: input.idempotencyKey ?? null
        })
        .returning();
      await emitEvent(tx, {
        name: 'agent.run_started',
        tenantId: ctx.tenantId,
        actor: ctx.userId ? { type: 'user', id: ctx.userId } : { type: 'system' },
        payload: { agentRunId: row!.id, recipeKey: recipe.key }
      });
      if (!deps.inline) await queueRun(tx, ctx.tenantId, row!.id);
      return { row: row!, created: true };
    },
    { db: deps.db }
  );
  if (deps.inline && run.created) await processAgentRun(ctx.tenantId, run.row.id, deps);
  return run.created ? await loadRun(ctx.tenantId, run.row.id, deps) : run.row;
}

export async function queueRun(tx: Tx, tenantId: string, agentRunId: string): Promise<void> {
  await enqueue('agent.run', { tenantId, agentRunId }, { tx, singletonKey: agentRunId });
}

async function loadRun(tenantId: string, id: string, deps: AgentDeps): Promise<RunRow> {
  return withTenant(
    sys(tenantId),
    async (tx) => {
      const [row] = await tx.select().from(agentRuns).where(eq(agentRuns.id, id)).limit(1);
      if (!row) throw new Error('agent run not found');
      return row;
    },
    { db: deps.db }
  );
}

/** The `agent.run` job: settles a run waiting on approvals, then runs the loop while it is running. */
export async function processAgentRun(
  tenantId: string,
  agentRunId: string,
  deps: AgentDeps = {}
): Promise<RunRow> {
  let run = await loadRun(tenantId, agentRunId, deps);
  if (run.status === 'awaiting_approval') {
    await settleAgentRun(tenantId, agentRunId, deps);
    run = await loadRun(tenantId, agentRunId, deps);
  }
  if (run.status === 'running') {
    await executeAgentRun(tenantId, agentRunId, deps);
    run = await loadRun(tenantId, agentRunId, deps);
  }
  return run;
}

async function endRun(
  tx: Tx,
  run: Pick<RunRow, 'id' | 'tenantId' | 'recipeKey'>,
  end: LoopEnd | { status: 'cancelled'; errorCode: string },
  from: 'running' | 'awaiting_approval' = 'running'
): Promise<void> {
  const waiting = end.status === 'awaiting_approval';
  const [row] = await tx
    .update(agentRuns)
    .set({
      status: end.status,
      output: end.status === 'done' ? end.output : undefined,
      errorCode: 'errorCode' in end ? end.errorCode : null,
      endedAt: waiting ? null : sql`now()`
    })
    .where(and(eq(agentRuns.id, run.id), eq(agentRuns.status, from)))
    .returning({ id: agentRuns.id });
  if (!row) return;
  await emitEvent(tx, {
    name: waiting ? 'agent.checkpoint_created' : 'agent.run_finished',
    tenantId: run.tenantId,
    actor: { type: 'system' },
    payload: waiting
      ? { agentRunId: run.id, approvalId: end.approvalId, kind: end.kind }
      : { agentRunId: run.id, recipeKey: run.recipeKey, status: end.status }
  });
}

async function writeStep(tx: Tx, run: RunRow, step: LoopStep): Promise<void> {
  const values = {
    agentRunId: run.id,
    tenantId: run.tenantId,
    seq: step.seq,
    kind: step.kind,
    toolSlug: step.toolSlug ?? null,
    input: step.input ?? null,
    output: step.output
      ? { ...step.output, content: step.output.content?.slice(0, MAX_CONTENT) }
      : null,
    llmUsageId: step.usage?.usageId ?? null,
    llmAuditId: step.usage?.auditId ?? null,
    status: step.status,
    reason: step.reason ?? null
  };
  // A side-effecting tool wrote its row as `started` first; this fills it in. An `unknown` row is final.
  await tx
    .insert(agentSteps)
    .values(values)
    .onConflictDoUpdate({
      target: [agentSteps.agentRunId, agentSteps.seq],
      set: {
        status: values.status,
        output: values.output,
        reason: values.reason,
        input: values.input
      },
      setWhere: sql`${agentSteps.status} <> 'unknown'`
    });
  if (step.kind === 'model' && step.usage) {
    await tx
      .update(agentRuns)
      .set({
        stepsUsed: sql`${agentRuns.stepsUsed} + 1`,
        costMicros: sql`${agentRuns.costMicros} + ${Math.round(step.usage.costMicros)}`,
        tokensIn: sql`${agentRuns.tokensIn} + ${step.usage.tokensIn}`,
        tokensOut: sql`${agentRuns.tokensOut} + ${step.usage.tokensOut}`
      })
      .where(eq(agentRuns.id, run.id));
  }
}

async function markStarted(
  tx: Tx,
  run: RunRow,
  seq: number,
  toolSlug: string,
  input: Record<string, unknown>
): Promise<void> {
  await tx.insert(agentSteps).values({
    agentRunId: run.id,
    tenantId: run.tenantId,
    seq,
    kind: 'tool',
    toolSlug,
    input,
    status: 'started'
  });
}

/** Steps left as `started` mean a side effect may or may not have happened. Never repeat it. */
async function failUnknownSideEffects(tx: Tx, run: RunRow): Promise<boolean> {
  const rows = await tx
    .update(agentSteps)
    .set({ status: 'unknown', reason: 'interrupted' })
    .where(and(eq(agentSteps.agentRunId, run.id), eq(agentSteps.status, 'started')))
    .returning({ id: agentSteps.id });
  if (!rows.length) return false;
  await endRun(tx, run, { status: 'failed', errorCode: 'unknown_side_effect' });
  return true;
}

/** The loop, from wherever the run's steps left it. Safe to call again after a crash. */
export async function executeAgentRun(
  tenantId: string,
  agentRunId: string,
  deps: AgentDeps = {}
): Promise<void> {
  const ctx = sys(tenantId);
  const loaded = await withTenant(
    ctx,
    async (tx) => {
      const [run] = await tx
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.id, agentRunId))
        .for('update')
        .limit(1);
      if (!run || run.status !== 'running') return null;
      if (await failUnknownSideEffects(tx, run)) return null;
      const recipe = getAgentRecipe(run.recipeKey);
      const model = recipe ? currentModel(recipe) : null;
      let stop: string | null = null;
      if (!getEnv().AGENTS_ENABLED) stop = 'agents_disabled';
      else if (!recipe || recipe.version !== run.recipeVersion) stop = 'unknown_recipe';
      else if (!model) stop = 'no_model';
      if (stop) {
        await endRun(tx, run, { status: 'failed', errorCode: stop });
        return null;
      }
      const steps = await tx
        .select()
        .from(agentSteps)
        .where(eq(agentSteps.agentRunId, run.id))
        .orderBy(asc(agentSteps.seq));
      return { run, recipe: recipe!, steps };
    },
    { db: deps.db }
  );
  if (!loaded) return;
  const { run, recipe, steps } = loaded;

  const transcript: TranscriptEntry[] = [];
  for (const s of steps) {
    const content = (s.output as { content?: unknown } | null)?.content;
    if (typeof content !== 'string') continue;
    transcript.push({ role: s.kind === 'model' ? 'assistant' : 'user', content });
  }
  const now = deps.now ?? (() => Date.now());
  const callModel = deps.callModel ?? runLlmTask;
  let lastAuditId: string | undefined;

  const end = await driveAgent({
    recipe,
    inputs: run.inputs as Record<string, unknown>,
    transcript,
    // The time limit counts from this resume: a run that waited days for a person is not out of time.
    state: {
      stepsUsed: run.stepsUsed,
      costMicros: Number(run.costMicros),
      startedAtMs: now(),
      nextSeq: (steps.at(-1)?.seq ?? 0) + 1
    },
    now,
    knownTools: new Set(Object.keys(PORTAL_TOOLS)),
    async callModel(messages): Promise<ModelTurn> {
      const r = await callModel(
        {
          tenantId,
          task: recipe.task,
          messages,
          json: true,
          subject: { type: 'agent_run', id: run.id },
          requestedBy: run.requestedBy
        },
        { db: deps.db }
      );
      lastAuditId = r.auditId;
      return {
        text: r.text,
        costMicros: r.costMicros ?? 0,
        tokensIn: r.promptTokens,
        tokensOut: r.completionTokens,
        usageId: r.usageId,
        auditId: r.auditId
      };
    },
    async runTool(name, args, seq) {
      const tool = PORTAL_TOOLS[name]!;
      if (tool.sideEffect) {
        // Committed before the tool runs, so a crash leaves a `started` row (SPEC-4-07-A5).
        await withTenant(ctx, (tx) => markStarted(tx, run, seq, name, { args }), { db: deps.db });
      }
      return withTenant(
        ctx,
        async (tx) => {
          const outcome = await tool.run(
            {
              tx,
              tenantId,
              agentRunId: run.id,
              inputs: run.inputs as Record<string, unknown>,
              llmAuditId: lastAuditId
            },
            args
          );
          if (tool.sideEffect) {
            await tx
              .update(agentSteps)
              .set({ status: outcome.status === 'refused' ? 'refused' : 'ok' })
              .where(and(eq(agentSteps.agentRunId, run.id), eq(agentSteps.seq, seq)));
          }
          return outcome;
        },
        { db: deps.db }
      );
    },
    async askHuman(reason) {
      return withTenant(
        ctx,
        async (tx) => {
          const { approval } = await requestApproval(tx, tenantId, {
            kind: 'other',
            subjectType: 'agent_question',
            subjectId: run.id,
            summary: reason.slice(0, 500),
            payload: { action: 'answer', question: reason },
            agentRunId: run.id,
            ...(lastAuditId ? { llmAuditId: lastAuditId } : {})
          });
          return { approvalId: approval.id };
        },
        { db: deps.db }
      );
    },
    async record(step) {
      await withTenant(ctx, (tx) => writeStep(tx, run, step), { db: deps.db });
    }
  });
  await withTenant(ctx, (tx) => endRun(tx, run, end), { db: deps.db });
}

/**
 * SPEC-4-08. Called when an approval on this run is decided or expires. Anything not approved cancels
 * the run with nothing done. When every approval is approved, the portal (not the model) does the
 * approved action, and the run goes on.
 */
export async function settleAgentRun(
  tenantId: string,
  agentRunId: string,
  deps: AgentDeps = {}
): Promise<void> {
  const ctx = sys(tenantId);
  const todo = await withTenant(
    ctx,
    async (tx) => {
      const [run] = await tx
        .select()
        .from(agentRuns)
        .where(eq(agentRuns.id, agentRunId))
        .for('update')
        .limit(1);
      if (!run || run.status !== 'awaiting_approval') return null;
      const rows = await tx.select().from(approvals).where(eq(approvals.agentRunId, run.id));
      if (rows.some((a) => a.status === 'pending')) return null;
      const refused = rows.find((a) => a.status !== 'approved');
      if (refused) {
        await endRun(
          tx,
          run,
          {
            status: 'cancelled',
            errorCode: refused.status === 'expired' ? 'approval_expired' : 'approval_rejected'
          },
          'awaiting_approval'
        );
        return null;
      }
      const steps = await tx
        .select({ seq: agentSteps.seq, input: agentSteps.input })
        .from(agentSteps)
        .where(eq(agentSteps.agentRunId, run.id))
        .orderBy(asc(agentSteps.seq));
      const applied = new Set(
        steps.map((s) => (s.input as { approvalId?: string } | null)?.approvalId).filter(Boolean)
      );
      const pending = rows.filter((a) => !applied.has(a.id));
      let seq = (steps.at(-1)?.seq ?? 0) + 1;
      const quotes: { approvalId: string; seq: number; quote: unknown }[] = [];
      for (const a of pending) {
        const payload = {
          ...(a.payload as Record<string, unknown>),
          ...(a.editedPayload as Record<string, unknown> | null)
        };
        if (payload.action === 'create_quote') {
          // Written as started and committed before the quote exists (SPEC-4-07-A5).
          await markStarted(tx, run, seq, 'create_quote', { approvalId: a.id });
          quotes.push({ approvalId: a.id, seq, quote: payload.quote });
        } else {
          const content =
            payload.action === 'send_message'
              ? 'A person approved the draft. A person sends it from the portal; you cannot send.'
              : `A person answered: ${a.decisionNote?.trim() || 'go ahead'}.`;
          await writeStep(tx, run, {
            seq,
            kind: 'check',
            status: 'ok',
            input: { approvalId: a.id },
            output: { content }
          });
        }
        seq += 1;
      }
      await tx.update(agentRuns).set({ status: 'running' }).where(eq(agentRuns.id, run.id));
      return { run, quotes };
    },
    { db: deps.db }
  );
  if (!todo) return;
  const make = deps.createQuote ?? createQuote;
  for (const q of todo.quotes) {
    const created = await make(ctx, q.quote as Parameters<typeof createQuote>[1], { db: deps.db });
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(agentSteps)
          .set({
            status: 'ok',
            output: {
              quoteId: created.quote.id,
              content: `A person approved the quote. Draft quote created with id ${created.quote.id}. It is not sent.`
            }
          })
          .where(and(eq(agentSteps.agentRunId, todo.run.id), eq(agentSteps.seq, q.seq))),
      { db: deps.db }
    );
  }
}
