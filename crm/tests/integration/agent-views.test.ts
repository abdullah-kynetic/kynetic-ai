import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { getClientAgentRun, listClientAgentRuns, recipeQualityView } from '@/server/agents';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// The client's AI runs page (SPEC-4-07 section 10) and Recipe quality (SPEC-4-09 section 10) read
// only through these views.

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const owner = (tenantId: string) => ({ tenantId, role: 'owner' as const, userId: IDS.ownerA });

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
});
afterAll(async () => {
  await db?.drop();
});

describe('agent run and recipe quality views', () => {
  it('lists only the business own runs and shows the pending checkpoint of a waiting run', async () => {
    const [run] =
      await db.admin`insert into agent_runs (tenant_id, recipe_key, recipe_version, prompt_hash, max_steps, inputs, status, cost_micros)
      values (${IDS.tenantA}, 'quote_draft', 1, 'h', 6, '{}', 'awaiting_approval', 1500) returning id`;
    await db.admin`insert into agent_steps (tenant_id, agent_run_id, seq, kind, tool_slug, status) values
      (${IDS.tenantA}, ${run!.id}, 1, 'model', null, 'ok'),
      (${IDS.tenantA}, ${run!.id}, 2, 'tool', 'propose_quote', 'ok')`;
    await db.admin`insert into approvals (tenant_id, kind, subject_type, subject_id, summary, required_role, agent_run_id)
      values (${IDS.tenantA}, 'money', 'quote', gen_random_uuid(), 'Quote for a deck repair', 'owner', ${run!.id})`;

    const a = await listClientAgentRuns(owner(IDS.tenantA), { db: appDb });
    const b = await listClientAgentRuns(owner(IDS.tenantB), { db: appDb });
    expect(a.rows.map((r) => r.id)).toContain(run!.id);
    expect(b.rows.map((r) => r.id)).not.toContain(run!.id);

    const detail = await getClientAgentRun(owner(IDS.tenantA), run!.id as string, { db: appDb });
    expect(detail.run).toMatchObject({ status: 'awaiting_approval', costMicros: 1500 });
    expect(detail.steps.map((s) => s.toolSlug)).toEqual([null, 'propose_quote']);
    expect(detail.checkpoint).toMatchObject({ kind: 'money', summary: 'Quote for a deck repair' });

    await expect(
      getClientAgentRun(owner(IDS.tenantB), run!.id as string, { db: appDb })
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('shows each recipe version with its reports, failed cases and approval state', async () => {
    await db.admin`insert into eval_reports (recipe_key, recipe_version, model, prompt_hash, set_version, total, passed, rate, threshold, passed_threshold, results)
      values ('quote_draft', 1, 'test/model', 'old-hash', 1, 8, 6, 0.75, 0.85, false,
        ${db.admin.json([
          { id: 'case-1', pass: true, reasons: [] },
          { id: 'case-2', pass: false, reasons: ['price not on the list'] }
        ])})`;
    const rows = await recipeQualityView({ userId: IDS.admin, role: 'admin' }, { db: appDb });
    const q = rows.find((r) => r.key === 'quote_draft')!;
    expect(q.approval).toEqual({ state: 'none' });
    expect(q.reports[0]).toMatchObject({
      model: 'test/model',
      rate: 0.75,
      passedThreshold: false,
      current: false,
      failed: [{ id: 'case-2', reasons: ['price not on the list'] }]
    });
  });
});
