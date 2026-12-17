import type { Db } from '../db/client';
import { registerWorker, scheduleRecurring } from '../jobs';
import { listScheduledTenants } from '../schedules';
import { sendCollectionAction, type CollectionsSendDeps } from './send';
import { runCollectionsSweep } from './service';

// SPEC-3-09 section 6. Hourly, so a tenant's day starts on time in its own timezone; the sweep only drafts
// on dates, and the gate decides whether a send may go out at this hour (quiet hours). Sends are off
// unless COLLECTIONS_SEND_ENABLED, and the module is off unless Abdullah turns it on for a client.

export const COLLECTIONS_CRON = '25 * * * *';

export async function runCollectionsDaily(deps: CollectionsSendDeps & { db?: Db } = {}) {
  const totals = { opened: 0, drafted: 0, sent: 0 };
  for (const t of await listScheduledTenants({ db: deps.db })) {
    const r = await runCollectionsSweep(t.tenantId, { db: deps.db, now: deps.now });
    totals.opened += r.opened;
    totals.drafted += r.drafted;
    for (const id of r.toSend)
      if ((await sendCollectionAction(t.tenantId, id, deps)) === 'sent') totals.sent += 1;
  }
  return totals;
}

export async function registerCollectionsWorker(): Promise<void> {
  await registerWorker('collections.daily', async () => {
    await runCollectionsDaily();
  });
}

export async function scheduleCollections(): Promise<void> {
  await scheduleRecurring('worker', 'collections.daily', COLLECTIONS_CRON, {}, 'collections-daily');
}
