import { and, eq, sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getWorkerDb, type Db } from '../db/client';
import { clientToolConnections } from '../db/schema/tool-connections';
import { registerWorker, scheduleRecurring } from '../jobs';
import { notify, type EnqueueEmail } from '../notifications';
import { withSystem, withTenant } from '../tenancy';
import { getToolProvider } from './provider-factory';
import { ProviderError, type ToolProvider, type ToolkitStatus } from './provider';
import { composioUserIdFor } from './service';

/** SPEC-COMP section 6: hourly [proposal]. */
export const TOOLS_HEALTH_CRON = '7 * * * *';

export const RECONNECT_NOTE = 'The tool provider says this connection needs to be reconnected.';

export type ToolsHealthDeps = {
  db?: Db;
  provider?: ToolProvider;
  /** Test seam; the default queues the notification email like every other notification. */
  enqueueEmail?: EnqueueEmail;
};

export type ToolsHealthResult = { checked: number; flipped: number; unreachable: number };

/**
 * Asks the provider about every active connection and flips the broken ones to `needs_reconnect`,
 * with an audit row and an in-app notice for the client. A provider outage changes nothing (the
 * connection may be fine). Provider calls run outside any database transaction.
 */
export async function runToolsHealth(deps: ToolsHealthDeps = {}): Promise<ToolsHealthResult> {
  const db = deps.db ?? getWorkerDb();
  const provider = deps.provider ?? getToolProvider();
  const tenants = await withSystem(
    (tx) => tx.execute<{ tenant_id: string }>(sql`select tenant_id from tool_health_tenants()`),
    { db }
  );
  const out: ToolsHealthResult = { checked: 0, flipped: 0, unreachable: 0 };
  for (const { tenant_id: tenantId } of Array.from(tenants)) {
    const ctx = { tenantId, role: 'system' as const };
    const active = await withTenant(
      ctx,
      (tx) =>
        tx
          .select({ id: clientToolConnections.id, toolkit: clientToolConnections.toolkit })
          .from(clientToolConnections)
          .where(eq(clientToolConnections.status, 'active'))
          .orderBy(clientToolConnections.toolkit),
      { db }
    );
    for (const row of active) {
      out.checked += 1;
      let status: ToolkitStatus;
      try {
        status = await provider.getStatus({
          composioUserId: composioUserIdFor(tenantId),
          toolkit: row.toolkit
        });
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        if (e.kind !== 'auth') {
          out.unreachable += 1;
          continue;
        }
        status = 'needs_reconnect';
      }
      if (status !== 'needs_reconnect' && status !== 'revoked') continue;
      const flipped = await withTenant(
        ctx,
        async (tx) => {
          const done = await tx
            .update(clientToolConnections)
            .set({ status: 'needs_reconnect', lastError: RECONNECT_NOTE, updatedAt: sql`now()` })
            .where(
              and(eq(clientToolConnections.id, row.id), eq(clientToolConnections.status, 'active'))
            )
            .returning({ id: clientToolConnections.id });
          if (!done.length) return false;
          await audit(tx, {
            action: 'tool.needs_reconnect',
            entity: 'client_tool_connection',
            entityId: row.toolkit
          });
          await notify(
            tx,
            {
              type: 'action_needed',
              title: 'A connected tool needs to be reconnected',
              body: `Kynetic can no longer use your ${row.toolkit} connection. Open Connected tools and choose Reconnect.`,
              link: '/dashboard/settings/tools'
            },
            deps.enqueueEmail ? { enqueueEmail: deps.enqueueEmail } : {}
          );
          return true;
        },
        { db }
      );
      if (flipped) out.flipped += 1;
    }
  }
  return out;
}

export async function registerToolsHealthWorker(): Promise<void> {
  await registerWorker('tools.health', async () => {
    // The job's run record holds the outcome; no log line is needed.
    await runToolsHealth();
  });
}

export async function scheduleToolsHealth(): Promise<void> {
  await scheduleRecurring('worker', 'tools.health', TOOLS_HEALTH_CRON, {}, 'tools-health-hourly');
}
