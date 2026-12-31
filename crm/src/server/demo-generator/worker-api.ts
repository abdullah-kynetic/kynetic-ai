import { z } from 'zod';
import type { Db } from '../db/client';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { withSystem } from '../tenancy';
import { claimNext, completeJob, failJob, heartbeat, reportBrandCheck, reportLimit } from './store';
import { tokensMatch } from './share';

// Scoped worker endpoints: claim next job, post outputs, report limit or failure, heartbeat. They are
// the only way the T3 worker touches the portal, and each one acts on a demo job only.

export const WORKER_ACTIONS = [
  'claim',
  'brand-check',
  'outputs',
  'limit',
  'fail',
  'heartbeat'
] as const;
export type WorkerAction = (typeof WORKER_ACTIONS)[number];

const claimBody = z.object({ worker: z.string().min(1).max(80) });
const jobId = z.object({ jobId: z.uuid() });
const bodies = {
  claim: claimBody,
  'brand-check': jobId.extend({
    confidence: z.enum(['high', 'medium', 'low', 'not_checked']),
    reason: z.string().min(1).max(1000)
  }),
  outputs: jobId.extend({ outputs: z.unknown(), log: z.string().max(20000).optional() }),
  limit: jobId.extend({ resetAt: z.string().nullable().optional() }),
  fail: jobId.extend({ error: z.string().min(1).max(4000) }),
  heartbeat: jobId
} as const;

export type WorkerResponse = { status: number; body: unknown };

export function authorizeWorker(authHeader: string | null): boolean {
  const env = getEnv();
  const token = env.DEMO_WORKER_TOKEN;
  if (!env.DEMO_GENERATOR_ENABLED || !token) return false;
  const given = /^Bearer (.+)$/.exec(authHeader ?? '')?.[1];
  return !!given && tokensMatch(given, token);
}

export async function handleWorker(
  action: string,
  rawBody: unknown,
  authHeader: string | null,
  opts: { db?: Db; now?: Date } = {}
): Promise<WorkerResponse> {
  // Off or no token: indistinguishable from a route that does not exist.
  if (!getEnv().DEMO_GENERATOR_ENABLED) return { status: 404, body: { ok: false } };
  if (!authorizeWorker(authHeader))
    return { status: 401, body: { ok: false, error: 'Unauthorized' } };
  if (!(WORKER_ACTIONS as readonly string[]).includes(action))
    return { status: 404, body: { ok: false } };
  const a = action as WorkerAction;
  const parsed = bodies[a].safeParse(rawBody ?? {});
  if (!parsed.success) return { status: 400, body: { ok: false, error: 'Invalid request body' } };
  const b = parsed.data as Record<string, unknown>;
  try {
    const result = await withSystem(
      async (tx) => {
        switch (a) {
          case 'claim': {
            const claimed = await claimNext(tx, String(b.worker), opts.now);
            if (!claimed) return { claimed: false };
            const d = claimed.demo;
            return {
              claimed: true,
              job: { id: claimed.job.id, attempt: claimed.job.attempts },
              demo: {
                id: d.id,
                slug: d.slug,
                businessName: d.businessName,
                websiteUrl: d.websiteUrl,
                metro: d.metro,
                mainProblem: d.mainProblem,
                customValues: d.customValues,
                problemCard: d.problemCard,
                buildBrief: d.buildBrief
              }
            };
          }
          case 'brand-check':
            return reportBrandCheck(tx, String(b.jobId), {
              confidence: b.confidence as 'high',
              reason: String(b.reason)
            });
          case 'outputs': {
            const row = await completeJob(
              tx,
              String(b.jobId),
              b.outputs,
              typeof b.log === 'string' ? b.log : ''
            );
            return { demoId: row.id, status: row.status };
          }
          case 'limit': {
            const job = await reportLimit(
              tx,
              String(b.jobId),
              (b.resetAt as string | null | undefined) ?? null,
              opts.now
            );
            return { status: job.status, nextAttemptAt: job.nextAttemptAt };
          }
          case 'fail': {
            const job = await failJob(tx, String(b.jobId), String(b.error), opts.now);
            return { status: job.status, nextAttemptAt: job.nextAttemptAt };
          }
          case 'heartbeat':
            return { alive: await heartbeat(tx, String(b.jobId), opts.now) };
        }
      },
      { db: opts.db }
    );
    return { status: 200, body: { ok: true, ...(result as object) } };
  } catch (e) {
    if (e instanceof AppError) return { status: e.status, body: { ok: false, error: e.message } };
    throw e;
  }
}
