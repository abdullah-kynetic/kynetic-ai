import { and, desc, eq, gt, gte, sql } from 'drizzle-orm';
import { asTenantAdmin } from '../admin/tenant-admin';
import type { StaffCaller } from '../admin/users';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { eventHookDeliveries } from '../db/schema';
import { AppError } from '../errors';
import { envelopeSchema } from '../events';
import { enqueue } from '../jobs';
import { uuidSchema } from '../validation';

// T4-A2 (SPEC-4-S1-02 sections 6, 10 and 11). What a Kynetic admin sees of one client's n8n event push,
// and the replay button for a failed delivery. A replay re-enqueues the same event id for the same
// subscriber; n8n drops an event id it has already seen, so a replay is harmless if n8n got it after all.

/** More failed pushes than this in one hour raise the alert (monitor.check) and the page banner. */
export const HOOK_FAILURE_ALERT_PER_HOUR = 3;

export type HookDeliveryRow = {
  id: string;
  eventId: string;
  eventName: string;
  status: string;
  attempt: number;
  httpStatus: number | null;
  skipReason: string | null;
  createdAt: string;
  replayedAt: string | null;
  /** True for the newest attempt of an event when it failed and was not replayed yet. */
  canReplay: boolean;
};

type Options = { db?: Db };

export async function getHookDeliveryOverview(
  caller: StaffCaller,
  tenantId: string,
  opts: Options & { now?: Date; limit?: number } = {}
) {
  const now = opts.now ?? new Date();
  return asTenantAdmin(caller, tenantId, opts, async (tx) => {
    const rows = await tx
      .select({
        id: eventHookDeliveries.id,
        eventId: eventHookDeliveries.eventId,
        eventName: eventHookDeliveries.eventName,
        subscriber: eventHookDeliveries.subscriber,
        status: eventHookDeliveries.status,
        attempt: eventHookDeliveries.attempt,
        httpStatus: eventHookDeliveries.httpStatus,
        skipReason: eventHookDeliveries.skipReason,
        createdAt: eventHookDeliveries.createdAt,
        replayedAt: eventHookDeliveries.replayedAt,
        hasEnvelope: sql<boolean>`${eventHookDeliveries.envelope} is not null`,
        newest: sql<boolean>`not exists (
          select 1 from event_hook_deliveries n
          where n.tenant_id = ${eventHookDeliveries.tenantId}
            and n.event_id = ${eventHookDeliveries.eventId}
            and n.subscriber = ${eventHookDeliveries.subscriber}
            and n.created_at > ${eventHookDeliveries.createdAt}
        )`
      })
      .from(eventHookDeliveries)
      .orderBy(desc(eventHookDeliveries.createdAt))
      .limit(Math.min(Math.max(opts.limit ?? 25, 1), 100));
    const [failed] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(eventHookDeliveries)
      .where(
        and(
          eq(eventHookDeliveries.status, 'failed'),
          gte(eventHookDeliveries.createdAt, new Date(now.getTime() - 3_600_000).toISOString())
        )
      );
    const deliveries: HookDeliveryRow[] = rows.map((r) => ({
      id: r.id,
      eventId: r.eventId,
      eventName: r.eventName,
      status: r.status,
      attempt: r.attempt,
      httpStatus: r.httpStatus,
      skipReason: r.skipReason,
      createdAt: r.createdAt,
      replayedAt: r.replayedAt,
      canReplay: r.status === 'failed' && r.hasEnvelope && r.newest && !r.replayedAt
    }));
    const failuresLastHour = Number(failed?.n ?? 0);
    return {
      last: deliveries[0] ?? null,
      deliveries,
      failuresLastHour,
      alerting: failuresLastHour > HOOK_FAILURE_ALERT_PER_HOUR
    };
  });
}

export type ReplayResult = { eventId: string; eventName: string };

/**
 * Sends a failed delivery again. Only the newest attempt of an event, only while it is failed, and only
 * once per failed row: a replay that fails in turn becomes the newest failed row and can be replayed.
 */
export async function replayHookDelivery(
  caller: StaffCaller,
  tenantId: string,
  deliveryId: string,
  opts: Options = {}
): Promise<ReplayResult> {
  if (!uuidSchema.safeParse(deliveryId).success) throw new AppError('NOT_FOUND');
  return asTenantAdmin(caller, tenantId, opts, async (tx) => {
    const [row] = await tx
      .select()
      .from(eventHookDeliveries)
      .where(eq(eventHookDeliveries.id, deliveryId))
      .for('update')
      .limit(1);
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'failed' || !row.envelope)
      throw new AppError('CONFLICT', { message: 'not_failed' });
    if (row.replayedAt) throw new AppError('CONFLICT', { message: 'already_replayed' });
    const [newer] = await tx
      .select({ id: eventHookDeliveries.id })
      .from(eventHookDeliveries)
      .where(
        and(
          eq(eventHookDeliveries.eventId, row.eventId),
          eq(eventHookDeliveries.subscriber, row.subscriber),
          gt(eventHookDeliveries.createdAt, row.createdAt)
        )
      )
      .limit(1);
    if (newer) throw new AppError('CONFLICT', { message: 'superseded' });
    const envelope = envelopeSchema.parse(row.envelope);
    if (envelope.id !== row.eventId || envelope.tenantId !== tenantId)
      throw new AppError('CONFLICT', { message: 'envelope_mismatch' });
    await enqueue(
      'event.subscriber',
      { envelope, subscriberId: row.subscriber },
      { tx, singletonKey: `${row.eventId}:${row.subscriber}:replay:${row.id}` }
    );
    await tx
      .update(eventHookDeliveries)
      .set({ replayedAt: sql`now()` })
      .where(eq(eventHookDeliveries.id, row.id));
    await audit(tx, {
      action: 'n8n_hook.replay',
      entity: 'event_hook_delivery',
      entityId: row.id,
      after: { eventId: row.eventId, eventName: row.eventName, subscriber: row.subscriber }
    });
    return { eventId: row.eventId, eventName: row.eventName };
  });
}
