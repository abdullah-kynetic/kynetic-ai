import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { tenants } from '../db/schema';

/** Today's calendar date in the tenant's timezone, as YYYY-MM-DD. `valid_until` and `due_on` are dates there. */
export async function tenantToday(tx: Tx, now: Date): Promise<string> {
  const [t] = await tx
    .select({ tz: tenants.timezone })
    .from(tenants)
    .where(eq(tenants.id, sql`app_tenant_id()`))
    .limit(1);
  return dateInZone(now, t?.tz ?? 'UTC');
}

export function dateInZone(now: Date, timeZone: string): string {
  let zone = timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    zone = 'UTC';
  }
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now);
  return p; // en-CA formats as YYYY-MM-DD
}
