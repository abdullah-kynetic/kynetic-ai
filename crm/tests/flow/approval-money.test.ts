import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLlmProvider } from '@/server/adapters/llm';
import type { FakeLlmProvider } from '@/server/adapters/llm/fake';
import { decideApproval } from '@/server/approvals';
import { runApprovalExpiry } from '@/server/approvals/schedules';
import type { Actor } from '@/server/auth/permissions';
import { processAgentRun, startAgentRun } from '@/server/agents';
import { resumeOnApproval } from '@/server/agents/jobs';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../helpers/fixtures';
import { newCustomer, type MoneyEnv } from '../helpers/money';
import { finish, quoteArgs, script, setupAgents, tool } from '../helpers/agents';

// SPEC-4-08 flow: an agent reaching a money action stops until a person decides. Approved, the portal
// creates the draft quote and the run goes on. Rejected or expired, nothing is created.
let env: MoneyEnv & { fake: FakeLlmProvider };
const ownerA: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner', canExport: false, canBulkDelete: false },
  viewAs: null
};

async function runToCheckpoint() {
  const contactId = await newCustomer(env);
  script(env.fake, [tool('propose_quote', quoteArgs(contactId)), finish({ note: 'quoted' })]);
  const run = await startAgentRun(
    ctx.ownerA(),
    {
      recipeKey: 'quote_draft',
      inputs: { contactId, jobDescription: 'Replace the kitchen faucet.' }
    },
    { db: env.appDb, inline: true }
  );
  const [approval] = await env.tdb
    .admin`select id, kind, status from approvals where agent_run_id = ${run.id}`;
  return { contactId, run, approval };
}
const quoteCount = async (contactId: string) =>
  (await env.tdb.admin`select id from quotes where contact_id = ${contactId}`).length;

beforeAll(async () => {
  env = await setupAgents();
});
afterAll(async () => {
  setLlmProvider(undefined);
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-4-08 flow: money action waits for a person', () => {
  it('SPEC-4-08-A1: the run pauses at the money checkpoint and the quote exists only after approval', async () => {
    const { contactId, run, approval } = await runToCheckpoint();
    expect(run.status).toBe('awaiting_approval');
    expect(approval).toMatchObject({ kind: 'money', status: 'pending' });
    expect(await quoteCount(contactId)).toBe(0);
    // Waking the run while the approval is pending changes nothing.
    expect((await processAgentRun(IDS.tenantA, run.id, { db: env.appDb })).status).toBe(
      'awaiting_approval'
    );

    await decideApproval(
      ctx.ownerA(),
      ownerA,
      approval.id,
      { decision: 'approved' },
      { db: env.appDb }
    );
    const done = await processAgentRun(IDS.tenantA, run.id, { db: env.appDb });
    expect(done.status).toBe('done');
    expect(await quoteCount(contactId)).toBe(1);
    const [q] = await env.tdb
      .admin`select status, total_minor from quotes where contact_id = ${contactId}`;
    expect(q).toMatchObject({ status: 'draft' });
    expect(Number(q.total_minor)).toBe(24000);
  });

  it('SPEC-4-08-A1: a rejected money approval cancels the run and creates nothing', async () => {
    const { contactId, run, approval } = await runToCheckpoint();
    await decideApproval(
      ctx.ownerA(),
      ownerA,
      approval.id,
      { decision: 'rejected', note: 'Price is wrong.' },
      { db: env.appDb }
    );
    const after = await processAgentRun(IDS.tenantA, run.id, { db: env.appDb });
    expect(after).toMatchObject({ status: 'cancelled', errorCode: 'approval_rejected' });
    expect(await quoteCount(contactId)).toBe(0);
  });

  it('SPEC-4-08-A7: an expired money approval cancels the run and creates nothing', async () => {
    const { contactId, run, approval } = await runToCheckpoint();
    await env.tdb
      .admin`update approvals set expires_at = now() - interval '1 minute' where id = ${approval.id}`;
    expect(await runApprovalExpiry({ db: createDb(env.tdb.worker) })).toBeGreaterThanOrEqual(1);
    const after = await processAgentRun(IDS.tenantA, run.id, { db: env.appDb });
    expect(after).toMatchObject({ status: 'cancelled', errorCode: 'approval_expired' });
    expect(await quoteCount(contactId)).toBe(0);
  });

  it('SPEC-4-08-A1: deciding an agent approval queues the run to resume', async () => {
    const { run, approval } = await runToCheckpoint();
    await resumeOnApproval({
      id: crypto.randomUUID(),
      name: 'approval.decided',
      version: 1,
      tenantId: IDS.tenantA,
      occurredAt: new Date().toISOString(),
      actor: { type: 'system' },
      payload: { approvalId: approval.id }
    });
    const jobs = await env.tdb.admin`select data from pgboss.job where name = 'agent.run'`;
    expect(jobs.some((j) => (j.data as { agentRunId?: string }).agentRunId === run.id)).toBe(true);
  });
});
