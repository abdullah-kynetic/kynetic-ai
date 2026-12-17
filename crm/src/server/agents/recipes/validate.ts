import { LLM_TASKS } from '../../adapters/llm/types';
import { MANDATORY_KINDS } from '../../approvals';
import { AGENT_TOOL_DESCRIPTIONS } from '../tool-descriptions';
import type { AgentRecipe } from './types';

/**
 * SPEC-4-07 section 3 and SPEC-4-08-A4. A manifest that breaks a rule cannot run. Returns the
 * problems found; an empty list means the manifest is valid.
 */
export function validateRecipe(recipe: AgentRecipe): string[] {
  const problems: string[] = [];
  for (const k of MANDATORY_KINDS) {
    if (recipe.checkpoints[k] !== 'always') problems.push(`checkpoint_${k}_required`);
  }
  for (const t of recipe.allowedTools) {
    if (!(t in AGENT_TOOL_DESCRIPTIONS)) problems.push(`unknown_tool_${t}`);
  }
  if (!(LLM_TASKS as readonly string[]).includes(recipe.task)) problems.push('unknown_task');
  if (!Number.isInteger(recipe.maxSteps) || recipe.maxSteps < 1 || recipe.maxSteps > 50) {
    problems.push('max_steps_out_of_range');
  }
  if (recipe.maxCostMicros <= 0) problems.push('max_cost_required');
  if (recipe.timeoutMs <= 0 || recipe.timeoutMs > 15 * 60_000)
    problems.push('timeout_out_of_range');
  if (!/^[a-z][a-z0-9_]{1,62}$/.test(recipe.key)) problems.push('bad_key');
  return problems;
}
