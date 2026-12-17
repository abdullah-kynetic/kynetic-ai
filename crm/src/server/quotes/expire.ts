import type { Db } from '../db/client';
import { listScheduledTenants } from '../schedules/fanout';
import { dateInZone } from './dates';
import { expireQuotes } from './service';

/** Daily job body (queue `quote.expire`): one pass over the operating tenants, each in its own timezone. */
export async function runQuoteExpiry(deps: { db?: Db; now?: Date } = {}): Promise<number> {
  const now = deps.now ?? new Date();
  let total = 0;
  for (const t of await listScheduledTenants({ db: deps.db })) {
    total += await expireQuotes(t.tenantId, dateInZone(now, t.timezone), { db: deps.db });
  }
  return total;
}
