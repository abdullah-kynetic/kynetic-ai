import { createHash } from 'node:crypto';
import { PROTOCOL_RULES } from '../protocol';
import { AGENT_TOOL_DESCRIPTIONS } from '../tool-descriptions';
import { quoteDraftRecipe } from './quote-draft';
import type { AgentRecipe } from './types';

export type { AgentRecipe, CheckpointRule } from './types';

/** Every agent recipe. Adding one needs an LLM_TASKS entry, a model map entry and an eval set. */
export const AGENT_RECIPES: Record<string, AgentRecipe> = {
  [quoteDraftRecipe.key]: quoteDraftRecipe
};

export function getAgentRecipe(key: string): AgentRecipe | null {
  return Object.prototype.hasOwnProperty.call(AGENT_RECIPES, key) ? AGENT_RECIPES[key]! : null;
}

/**
 * SPEC-4-09 section 9. Anything that changes what the model is asked changes this hash, and an approval
 * holds only for the hash its eval report was run on. A model change changes it too.
 */
export function promptHash(recipe: AgentRecipe, model: string): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        key: recipe.key,
        version: recipe.version,
        model,
        prompt: recipe.systemPrompt,
        protocol: PROTOCOL_RULES,
        tools: [...recipe.allowedTools].sort().map((t) => [t, AGENT_TOOL_DESCRIPTIONS[t] ?? null]),
        evalSet: recipe.evalSet
      })
    )
    .digest('hex')
    .slice(0, 32);
}
