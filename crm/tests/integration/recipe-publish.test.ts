import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLlmProvider } from '@/server/adapters/llm';
import {
  approveRecipeVersion,
  recipeApprovalState,
  recordEvalReport,
  revokeRecipeApproval
} from '@/server/agents/evals';
import { promptHash } from '@/server/agents/recipes';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';
import type { Db } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { issueServiceToken } from '@/server/service-auth';
import { withTenant } from '@/server/tenancy';
import { GET as getSettings } from '@/app/api/service/recipes/[key]/settings/route';
import { ctx } from '../helpers/fixtures';
import { type MoneyEnv } from '../helpers/money';
import { ADMIN, AGENT_MODEL, passing, setupAgents } from '../helpers/agents';

// SPEC-4-09. Publishing an agent recipe version: only on a passing report, only while the report
// matches the recipe as it is now, and revocation is visible to the settings endpoint at once.
let env: MoneyEnv;
const key = { recipeKey: quoteDraftRecipe.key, recipeVersion: quoteDraftRecipe.version };
const state = (recipe = quoteDraftRecipe, model: string | null = AGENT_MODEL) =>
  withTenant(ctx.ownerA(), (tx) => recipeApprovalState(tx, recipe, model), { db: env.appDb });

beforeAll(async () => {
  env = await setupAgents();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = env.appDb;
});
afterAll(async () => {
  setLlmProvider(undefined);
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-4-09 recipe evaluation and publishing', () => {
  it('SPEC-4-09-A1: a version whose report is below threshold cannot be approved', async () => {
    const low = await recordEvalReport(
      'system',
      {
        recipe: quoteDraftRecipe,
        model: AGENT_MODEL,
        result: { ...passing(10), passed: 8, rate: 0.8 }
      },
      { db: env.appDb }
    );
    expect(low.passedThreshold).toBe(false);
    await expect(
      approveRecipeVersion(ADMIN, { ...key, evalReportId: low.id }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'below_threshold' });

    const incomplete = await recordEvalReport(
      'system',
      { recipe: quoteDraftRecipe, model: AGENT_MODEL, result: passing(), complete: false },
      { db: env.appDb }
    );
    await expect(
      approveRecipeVersion(ADMIN, { ...key, evalReportId: incomplete.id }, { db: env.appDb })
    ).rejects.toMatchObject({ code: 'below_threshold' });

    // Only Kynetic staff in platform context can approve: a client owner's session cannot write.
    await expect(
      env.tdb
        .app`insert into recipe_approvals (recipe_key, recipe_version, eval_report_id, approved_by)
        values ('quote_draft', 1, ${low.id}, ${ADMIN.userId})`
    ).rejects.toThrow();
  });

  it('SPEC-4-09-A3: changing the prompt changes prompt_hash and voids the approval', async () => {
    expect((await state()).approved).toBe(true);
    const edited = {
      ...quoteDraftRecipe,
      systemPrompt: `${quoteDraftRecipe.systemPrompt} Be brief.`
    };
    expect(promptHash(edited, AGENT_MODEL)).not.toBe(promptHash(quoteDraftRecipe, AGENT_MODEL));
    expect((await state(edited)).approved).toBe(false);
    const moreTools = {
      ...quoteDraftRecipe,
      allowedTools: [...quoteDraftRecipe.allowedTools, 'get_contact_2']
    };
    expect(promptHash(moreTools, AGENT_MODEL)).not.toBe(promptHash(quoteDraftRecipe, AGENT_MODEL));
    expect((await state(quoteDraftRecipe, 'test/another-model')).approved).toBe(false);
  });

  it('SPEC-4-09-A4: a revoked approval makes the settings endpoint return agent.approved false', async () => {
    const { token } = await issueServiceToken(
      ctx.ownerA(),
      { label: 'agent-settings', scopes: ['settings:read'] },
      { db: env.appDb }
    );
    const read = async () => {
      const res = await getSettings(
        new Request('http://localhost/api/service/recipes/quote_draft/settings', {
          headers: { authorization: `Bearer ${token}` }
        }),
        { params: Promise.resolve({ key: 'quote_draft' }) }
      );
      expect(res.status).toBe(200);
      return ((await res.json()) as { data: { enabled: boolean; agent: { approved: boolean } } })
        .data;
    };
    expect(await read()).toMatchObject({ enabled: true, agent: { approved: true } });
    expect(await revokeRecipeApproval(ADMIN, key, { db: env.appDb })).toBe(1);
    expect(await read()).toMatchObject({
      enabled: false,
      agent: { approved: false, evalReportId: null }
    });
  });
});
