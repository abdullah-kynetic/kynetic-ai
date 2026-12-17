import { inArray } from 'drizzle-orm';
import { emailBroadcasts } from '../db/schema';
import { enqueue, registerWorker, scheduleRecurring } from '../jobs';
import { withTenant } from '../tenancy';
import { dispatchBroadcast, sendBatch } from './broadcasts';
import { getEnv } from '../env';
import { runEmailUpgradeCheck } from './upgrade-alerts';

// SPEC-6-02 section 6. Payloads carry ids only. One job per broadcast at a time (singleton key).

export type BroadcastJob = { tenantId: string; broadcastId: string };

export async function enqueueBroadcastDispatch(job: BroadcastJob, at?: Date): Promise<void> {
  await enqueue('email.broadcast.dispatch', job, {
    singletonKey: `dispatch:${job.broadcastId}`,
    ...(at && at.getTime() > Date.now() ? { startAfter: at } : {})
  });
}

export async function enqueueBroadcastBatch(job: BroadcastJob, delaySec = 0): Promise<void> {
  await enqueue('email.broadcast.send_batch', job, {
    singletonKey: `batch:${job.broadcastId}`,
    ...(delaySec > 0 ? { startAfter: delaySec } : {})
  });
}

/** For after the flag is turned on or a broadcast is resumed: queue what is waiting for this tenant. */
export async function sweepBroadcasts(tenantId: string): Promise<number> {
  if (!getEnv().EMAIL_BROADCASTS_ENABLED) return 0;
  const rows = await withTenant({ tenantId, role: 'system' }, (tx) =>
    tx
      .select({ id: emailBroadcasts.id, status: emailBroadcasts.status })
      .from(emailBroadcasts)
      .where(inArray(emailBroadcasts.status, ['scheduled', 'sending']))
  );
  for (const r of rows) {
    const job = { tenantId, broadcastId: r.id };
    if (r.status === 'scheduled') await enqueueBroadcastDispatch(job);
    else await enqueueBroadcastBatch(job);
  }
  return rows.length;
}

export async function registerBroadcastWorkers(): Promise<void> {
  await registerWorker<BroadcastJob>('email.broadcast.dispatch', async (job) => {
    const r = await dispatchBroadcast({ tenantId: job.tenantId, role: 'system' }, job.broadcastId);
    if (r === 'started') await enqueueBroadcastBatch(job);
  });
  await registerWorker<BroadcastJob>('email.broadcast.send_batch', async (job) => {
    const r = await sendBatch({ tenantId: job.tenantId, role: 'system' }, job.broadcastId);
    if (r.outcome === 'more' || r.outcome === 'slow') await enqueueBroadcastBatch(job, r.delaySec);
  });
  // SPEC-6-02-A15: the usage-based upgrade alerts. Runs whatever the broadcast flag says: it only reads counts.
  await registerWorker('email.upgrade_check', async () => {
    await runEmailUpgradeCheck();
  });
  await scheduleRecurring(
    'worker',
    'email.upgrade_check',
    '5 * * * *',
    {},
    'email-upgrade-check-hourly'
  );
}
