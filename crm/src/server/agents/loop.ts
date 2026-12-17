import { ProviderError } from '../adapters/errors';
import {
  asData,
  buildAgentMessages,
  parseAgentAction,
  REPAIR_PROMPT,
  type TranscriptEntry
} from './protocol';
import type { AgentRecipe } from './recipes';
import { AGENT_TOOL_DESCRIPTIONS } from './tool-descriptions';
import type { ApprovalKind } from '../approvals';
import type { LlmMessage } from '../adapters/llm/types';

// SPEC-4-07 section 2. The bounded loop (perceive, reason, act, check) with every side effect injected,
// so the runtime (database) and the eval runner (fixtures) drive the same code.

export type ToolOutcome =
  | { status: 'ok'; output: unknown }
  | { status: 'refused'; reason: string }
  | { status: 'checkpoint'; output: unknown; kind: ApprovalKind; approvalId: string };

export type ModelTurn = {
  text: string;
  costMicros: number;
  tokensIn: number;
  tokensOut: number;
  usageId?: string;
  auditId?: string;
};

export type LoopStep = {
  seq: number;
  kind: 'model' | 'tool' | 'check' | 'finish';
  status: 'ok' | 'refused' | 'failed' | 'bad_output';
  toolSlug?: string;
  input?: unknown;
  /** `content` is the transcript entry this step adds; it is what a resumed run replays. */
  output?: { content?: string; [k: string]: unknown };
  reason?: string;
  usage?: Omit<ModelTurn, 'text'>;
};

export type LoopState = {
  stepsUsed: number;
  costMicros: number;
  startedAtMs: number;
  nextSeq: number;
};

export type LoopEnd =
  | { status: 'done'; output: Record<string, unknown> }
  | { status: 'awaiting_approval'; approvalId: string; kind: ApprovalKind }
  | { status: 'failed' | 'capped' | 'timed_out'; errorCode: string };

export type LoopIO = {
  recipe: AgentRecipe;
  inputs: Record<string, unknown>;
  transcript: TranscriptEntry[];
  state: LoopState;
  now(): number;
  callModel(messages: LlmMessage[]): Promise<ModelTurn>;
  /** Only called for a tool on the recipe's allow-list with a known name. Tenant comes from the run. */
  runTool(name: string, args: Record<string, unknown>, seq: number): Promise<ToolOutcome>;
  askHuman(reason: string): Promise<{ approvalId: string }>;
  record(step: LoopStep): Promise<void>;
  /** Names the runtime can execute. A name outside this set is refused even if a manifest lists it. */
  knownTools: ReadonlySet<string>;
};

const providerCode = (e: ProviderError) =>
  e.code === 'llm_disabled' || e.code === 'llm_not_configured' || e.code === 'no_model'
    ? e.code
    : 'model_unavailable';

export async function driveAgent(io: LoopIO): Promise<LoopEnd> {
  const { recipe, state } = io;
  const tools = recipe.allowedTools.map((name) => ({
    name,
    description: AGENT_TOOL_DESCRIPTIONS[name] ?? name
  }));
  let repairUsed = false;
  for (;;) {
    if (state.stepsUsed >= recipe.maxSteps) return { status: 'failed', errorCode: 'step_limit' };
    if (io.now() - state.startedAtMs > recipe.timeoutMs) {
      return { status: 'timed_out', errorCode: 'timeout' };
    }
    if (state.costMicros >= recipe.maxCostMicros)
      return { status: 'capped', errorCode: 'run_cost_cap' };

    let turn: ModelTurn;
    try {
      turn = await io.callModel(
        buildAgentMessages(recipe.systemPrompt, tools, io.inputs, io.transcript)
      );
    } catch (e) {
      // By name, so the eval runner does not import the metering module (and its database code).
      if (e instanceof Error && e.name === 'LlmCapReachedError')
        return { status: 'capped', errorCode: 'llm_cap' };
      if (e instanceof ProviderError) return { status: 'failed', errorCode: providerCode(e) };
      throw e;
    }
    state.stepsUsed += 1;
    state.costMicros += turn.costMicros;
    const parsed = parseAgentAction(turn.text);
    const { text, ...usage } = turn;
    await io.record({
      seq: state.nextSeq++,
      kind: 'model',
      status: parsed.ok ? 'ok' : 'bad_output',
      output: { content: text.slice(0, 4000) },
      reason: parsed.ok ? undefined : parsed.problem,
      usage
    });
    io.transcript.push({ role: 'assistant', content: text.slice(0, 4000) });

    if (!parsed.ok) {
      if (repairUsed) return { status: 'failed', errorCode: 'bad_output' };
      repairUsed = true;
      await io.record({
        seq: state.nextSeq++,
        kind: 'check',
        status: 'ok',
        output: { content: REPAIR_PROMPT },
        reason: 'repair'
      });
      io.transcript.push({ role: 'user', content: REPAIR_PROMPT });
      continue;
    }
    repairUsed = false;
    const action = parsed.action;

    if (action.action === 'finish') {
      await io.record({
        seq: state.nextSeq++,
        kind: 'finish',
        status: 'ok',
        output: { result: action.output }
      });
      return { status: 'done', output: action.output };
    }

    if (action.action === 'ask_human') {
      const { approvalId } = await io.askHuman(action.reason);
      return { status: 'awaiting_approval', approvalId, kind: 'other' };
    }

    const seq = state.nextSeq++;
    const allowed = recipe.allowedTools.includes(action.tool) && io.knownTools.has(action.tool);
    if (!allowed) {
      const note = `Tool ${action.tool} is not available to you. Use only the listed tools.`;
      await io.record({
        seq,
        kind: 'tool',
        toolSlug: action.tool,
        status: 'refused',
        reason: 'not_allowed',
        input: { args: action.args },
        output: { content: note }
      });
      io.transcript.push({ role: 'user', content: note });
      continue;
    }
    const outcome = await io.runTool(action.tool, action.args, seq);
    if (outcome.status === 'refused') {
      const note = `Tool ${action.tool} was refused: ${outcome.reason}.`;
      await io.record({
        seq,
        kind: 'tool',
        toolSlug: action.tool,
        status: 'refused',
        reason: outcome.reason,
        input: { args: action.args },
        output: { content: note }
      });
      io.transcript.push({ role: 'user', content: note });
      continue;
    }
    const content = `Result of ${action.tool}:\n${asData('tool_result', outcome.output)}`;
    await io.record({
      seq,
      kind: 'tool',
      toolSlug: action.tool,
      status: 'ok',
      input: { args: action.args },
      output: { content }
    });
    io.transcript.push({ role: 'user', content });
    if (outcome.status === 'checkpoint') {
      return { status: 'awaiting_approval', approvalId: outcome.approvalId, kind: outcome.kind };
    }
  }
}
