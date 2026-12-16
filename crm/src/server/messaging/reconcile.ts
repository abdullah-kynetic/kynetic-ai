import { sql } from 'drizzle-orm';
import type { SmsProvider } from '../adapters/sms/types';
import { getWorkerDb, type Db } from '../db/client';
import { listScheduledTenants } from '../schedules/fanout';
import { withTenant, type TenantContextInput } from '../tenancy';
import { applyStatus } from './twilio-events';

// SPEC-1-05 A6. A callback that never arrives leaves a text at "sent". After a delay we ask the
// provider for the real state and apply it through the same path as a callback (so a late result
// never undoes "delivered", and the carrier-opt-out rule still applies).

export async function reconcileStuckSent(
  ctx: TenantContextInput,
  deps: { provider: SmsProvider; now?: Date; olderThanMinutes?: number; db?: Db }
): Promise<{ checked: number; resolved: number }> {
  const db = deps.db ?? getWorkerDb();
  const cutoff = new Date(
    (deps.now ?? new Date()).getTime() - (deps.olderThanMinutes ?? 30) * 60_000
  ).toISOString();
  if (!deps.provider.getMessageStatus) return { checked: 0, resolved: 0 };

  const stuck = await withTenant(
    ctx,
    (tx) =>
      tx.execute<{ provider_message_id: string; from_address: string; to_address: string }>(
        sql`SELECT provider_message_id, from_address, to_address FROM messages
            WHERE tenant_id = ${ctx.tenantId} AND channel = 'sms' AND direction = 'outbound'
              AND status = 'sent' AND provider_message_id IS NOT NULL AND sent_at < ${cutoff}::timestamptz
            ORDER BY sent_at LIMIT 100`
      ),
    { db }
  );
  let resolved = 0;
  for (const m of stuck) {
    const s = await deps.provider.getMessageStatus(m.provider_message_id);
    if (!s || s.status === 'sent') continue;
    await applyStatus(
      ctx,
      {
        providerId: m.provider_message_id,
        status: s.status,
        errorCode: s.errorCode,
        fromE164: m.from_address,
        toE164: m.to_address
      },
      db
    );
    resolved += 1;
  }
  return { checked: stuck.length, resolved };
}

/** Every tenant that has a text stuck in `sent` is checked. Runs from the `messaging.reconcile` schedule. */
export async function reconcileAllTenants(deps: {
  provider: SmsProvider;
  now?: Date;
  db?: Db;
}): Promise<{ tenants: number; resolved: number }> {
  const db = deps.db ?? getWorkerDb();
  if (!deps.provider.getMessageStatus) return { tenants: 0, resolved: 0 };
  // Operating tenants come from the existing scheduler list; each is then handled under its own context.
  const ids = (await listScheduledTenants({ db })).map((t) => ({ tenant_id: t.tenantId }));
  let resolved = 0;
  for (const { tenant_id } of ids) {
    const r = await reconcileStuckSent({ tenantId: tenant_id, role: 'system' }, { ...deps, db });
    resolved += r.resolved;
  }
  return { tenants: ids.length, resolved };
}
