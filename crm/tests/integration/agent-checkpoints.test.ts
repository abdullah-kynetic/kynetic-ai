import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLlmProvider } from '@/server/adapters/llm';
import type { FakeLlmProvider } from '@/server/adapters/llm/fake';
import { FakeSmsProvider } from '@/server/adapters/sms/fake';
import { decideApproval } from '@/server/approvals';
import { sendApprovedDraft } from '@/server/approvals/send-approved';
import type { Actor } from '@/server/auth/permissions';
import { startAgentRun } from '@/server/agents';
import { validateRecipe } from '@/server/agents/recipes/validate';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';
import { revokeConsent } from '@/server/consent';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { ctx, IDS } from '../helpers/fixtures';
import { GATE_OPEN, newCustomer, NOON, type MoneyEnv } from '../helpers/money';
import { finish, script, setupAgents, tool } from '../helpers/agents';

let env: MoneyEnv & { fake: FakeLlmProvider };
const sms = new FakeSmsProvider();
const ownerA: Actor = {
  userId: IDS.ownerA,
  kyneticRole: null,
  membership: { tenantId: IDS.tenantA, role: 'owner', canExport: false, canBulkDelete: false },
  viewAs: null
};

async function draftFor(contactId: string) {
  script(env.fake, [
    tool('draft_message', {
      contactId,
      channel: 'sms',
      body: 'Hi, your quote is ready to look at.'
    }),
    finish()
  ]);
  const run = await startAgentRun(
    ctx.ownerA(),
    { recipeKey: 'quote_draft', inputs: { contactId, jobDescription: 'Patch drywall.' } },
    { db: env.appDb, inline: true }
  );
  const [approval] = await env.tdb
    .admin`select id, kind, status from approvals where agent_run_id = ${run.id}`;
  return { run, approval };
}

beforeAll(async () => {
  env = await setupAgents();
});
afterAll(async () => {
  setLlmProvider(undefined);
  await stopJobs();
  await env?.tdb.drop();
});

describe('SPEC-4-08 checkpoints on agent drafts', () => {
  it('SPEC-4-08-A8: a first message to a never-messaged contact creates a first_message approval', async () => {
    const contactId = await newCustomer(env, { consent: 'sms' });
    const { run, approval } = await draftFor(contactId);
    expect(run.status).toBe('awaiting_approval');
    expect(approval).toMatchObject({ kind: 'first_message', status: 'pending' });
  });

  it('SPEC-4-08-A6: an approved draft is still refused by the gate when the contact opted out', async () => {
    const contactId = await newCustomer(env, { consent: 'sms' });
    const { approval } = await draftFor(contactId);
    await decideApproval(
      ctx.ownerA(),
      ownerA,
      approval.id,
      { decision: 'approved' },
      { db: env.appDb }
    );
    await revokeConsent(
      ctx.ownerA(),
      { contactId, channel: 'sms', source: 'inbound_stop', capturedText: 'STOP' },
      { db: createDb(env.tdb.worker) }
    );
    const before = sms.sent.length;
    const r = await sendApprovedDraft(ctx.ownerA(), approval.id, {
      db: env.appDb,
      sms,
      now: NOON,
      gate: GATE_OPEN
    });
    expect(r.status).toBe('blocked');
    expect(['consent_revoked', 'opted_out']).toContain((r as { reason: string }).reason);
    // And with outbound off (the default), the gate refuses first.
    const off = await sendApprovedDraft(ctx.ownerA(), approval.id, {
      db: env.appDb,
      sms,
      now: NOON
    });
    expect(off).toMatchObject({ status: 'blocked', reason: 'outbound_disabled' });
    expect(sms.sent).toHaveLength(before);
  });

  it('SPEC-4-08-A4: the shipped recipe keeps every mandatory checkpoint', () => {
    expect(validateRecipe(quoteDraftRecipe)).toEqual([]);
  });
});
