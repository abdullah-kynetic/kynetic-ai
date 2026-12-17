import type { z } from 'zod';
import type { LlmTask } from '../../adapters/llm/types';
import type { ModuleKey } from '../../modules/keys';
import type { ApprovalKind } from '../../approvals';

/** `always` means the recipe stops for a person at that kind of action; `none` means it never takes one. */
export type CheckpointRule = 'always' | 'none';

/** SPEC-4-07 section 3. A recipe manifest is code. The registry test checks each one. */
export type AgentRecipe = {
  key: string;
  version: number;
  label: string;
  /** The model task; it has its own model map entry and eval set. */
  task: LlmTask;
  /** The tenant module that must be on for the recipe to run. */
  moduleKey: ModuleKey;
  systemPrompt: string;
  inputSchema: z.ZodType<Record<string, unknown>>;
  /** Fields of `inputs` the recipe reads (personal data minimization). */
  perception: string[];
  allowedTools: string[];
  maxSteps: number;
  maxCostMicros: number;
  timeoutMs: number;
  checkpoints: Record<ApprovalKind, CheckpointRule>;
  /** Eval fixtures in crm/llm-evals/<file>. */
  evalSet: { file: string; setVersion: number };
};
