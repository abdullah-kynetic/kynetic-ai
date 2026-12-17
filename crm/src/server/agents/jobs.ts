import { eq } from 'drizzle-orm';
import { getWorkerDb } from '../db/client';
import { approvals } from '../db/schema';
import { subscribe, type EventEnvelope } from '../events';
import { registerWorker } from '../jobs';
import { withTenant } from '../tenancy';
import { processAgentRun, queueRun } from './runtime';

// SPEC-4-07 and SPEC-4-08 wiring for the worker: the `agent.run` job, and a subscriber that wakes a
// waiting run when one of its approvals is decided or expires.

export const AGENT_RESUME_SUBSCRIBER = 'agents.resume-on-approval';

/** Queues the run behind an approval, if the approval belongs to an agent run. */
export async function resumeOnApproval(env: EventEnvelope): Promise<void> {
  const approvalId = env.payload.approvalId;
  if (typeof approvalId !== 'string') return;
  await withTenant(
    { tenantId: env.tenantId, role: 'system' },
    async (tx) => {
      const [row] = await tx
        .select({ agentRunId: approvals.agentRunId })
        .from(approvals)
        .where(eq(approvals.id, approvalId))
        .limit(1);
      if (row?.agentRunId) await queueRun(tx, env.tenantId, row.agentRunId);
    },
    { db: getWorkerDb() }
  );
}

export async function registerAgentWorkers(): Promise<void> {
  for (const name of ['approval.decided', 'approval.expired']) {
    subscribe(name, AGENT_RESUME_SUBSCRIBER, resumeOnApproval);
  }
  await registerWorker<{ tenantId: string; agentRunId: string }>('agent.run', async (job) => {
    await processAgentRun(job.tenantId, job.agentRunId, { db: getWorkerDb() });
  });
}
