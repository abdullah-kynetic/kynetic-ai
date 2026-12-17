import { dealsScope } from '@/server/deals';
import { getEnv } from '@/server/env';
import { isModuleEnabled } from '@/server/modules';
import { AGENT_RECIPES } from '@/server/agents';
import { headers } from 'next/headers';

// SPEC-4-07 section 10: anyone who may read the business's data may see its AI runs. "Module off"
// means no recipe's module is on for the business.
export async function aiRunsContext() {
  const ctx = await dealsScope(await headers(), 'read');
  if (!ctx) return { kind: 'no_permission' as const };
  const modules = [...new Set(Object.values(AGENT_RECIPES).map((r) => r.moduleKey))];
  const on = (await Promise.all(modules.map((m) => isModuleEnabled(ctx, m)))).some(Boolean);
  return {
    kind: 'ok' as const,
    ctx,
    moduleOn: on,
    flagOn: getEnv().AGENTS_ENABLED
  };
}
