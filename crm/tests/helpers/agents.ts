import { setLlmProvider } from '@/server/adapters/llm';
import { FakeLlmProvider } from '@/server/adapters/llm/fake';
import type { LlmRequest } from '@/server/adapters/llm/types';
import { approveRecipeVersion, recordEvalReport } from '@/server/agents/evals';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';
import { resetEnvCacheForTests } from '@/server/env';
import { IDS } from './fixtures';
import { setupMoney, type MoneyEnv } from './money';

// Shared set-up for the agent runtime tests (SPEC-4-07, 4-08, 4-09). Tenant A has the quotes module,
// agents and the model switch are on with a stand-in model, and the quote recipe is approved.

export const AGENT_MODEL = 'test/agent-model';
export const ADMIN = { userId: IDS.admin, role: 'admin' as const };

export function setAgentEnv(over: Record<string, string> = {}): void {
  Object.assign(process.env, {
    AGENTS_ENABLED: 'true',
    LLM_ENABLED: 'true',
    PROVIDER_MODE: 'stub',
    OUTBOUND_ENABLED: 'false',
    LLM_MODELS: JSON.stringify({ agent_quote_draft: AGENT_MODEL }),
    ...over
  });
  resetEnvCacheForTests();
}

export const passing = (n = 8) => ({
  recipeKey: quoteDraftRecipe.key,
  total: n,
  passed: n,
  rate: 1,
  results: Array.from({ length: n }, (_, i) => ({
    id: `c${i}`,
    pass: true,
    reasons: [],
    output: ''
  }))
});

export async function approveQuoteRecipe(env: MoneyEnv): Promise<string> {
  const report = await recordEvalReport(
    'system',
    { recipe: quoteDraftRecipe, model: AGENT_MODEL, result: passing() },
    { db: env.appDb }
  );
  await approveRecipeVersion(
    ADMIN,
    {
      recipeKey: quoteDraftRecipe.key,
      recipeVersion: quoteDraftRecipe.version,
      evalReportId: report.id
    },
    { db: env.appDb }
  );
  return report.id;
}

export async function setupAgents(): Promise<MoneyEnv & { fake: FakeLlmProvider }> {
  const env = await setupMoney();
  setAgentEnv();
  const fake = new FakeLlmProvider();
  setLlmProvider(fake);
  await approveQuoteRecipe(env);
  return { ...env, fake };
}

type Action = Record<string, unknown>;
/** Answers the model turns of a run in order; the last answer repeats. */
export function script(fake: FakeLlmProvider, answers: (Action | string)[]): void {
  let i = 0;
  fake.respond = (_r: LlmRequest) => {
    const a = answers[Math.min(i, answers.length - 1)]!;
    i += 1;
    return typeof a === 'string' ? a : JSON.stringify(a);
  };
}

export const tool = (name: string, args: Record<string, unknown> = {}) => ({
  action: 'tool',
  tool: name,
  args,
  reason: 'test'
});
export const finish = (output: Record<string, unknown> = {}) => ({
  action: 'finish',
  output,
  reason: 'test'
});
export const quoteArgs = (contactId: string) => ({
  contactId,
  title: 'Faucet swap',
  lines: [{ description: 'Kitchen faucet install', quantity: 1, unitPriceMinor: 24000 }]
});
