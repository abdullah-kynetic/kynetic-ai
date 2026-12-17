import { and, eq, gt, lt } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { externalBusyBlocks, externalCalendarConnections } from '../db/schema';

// SPEC-2-05: the read side the availability engine uses. Kept apart from the pull code so the
// appointments module does not import jobs, notifications or secrets.

/**
 * Busy blocks that apply to one resource in a window. Only active connections count, so a calendar
 * that needs a new sign-in stops blocking slots (SPEC-2-11 section 11) instead of using stale times.
 */
export async function busyBlocksForResource(
  tx: Tx,
  resourceId: string,
  win: { from: Date; to: Date }
): Promise<{ blocksFrom: Date; blocksUntil: Date }[]> {
  const rows = await tx
    .select({ s: externalBusyBlocks.startsAt, e: externalBusyBlocks.endsAt })
    .from(externalBusyBlocks)
    .innerJoin(
      externalCalendarConnections,
      eq(externalCalendarConnections.id, externalBusyBlocks.connectionId)
    )
    .where(
      and(
        eq(externalCalendarConnections.resourceId, resourceId),
        eq(externalCalendarConnections.status, 'active'),
        lt(externalBusyBlocks.startsAt, win.to.toISOString()),
        gt(externalBusyBlocks.endsAt, win.from.toISOString())
      )
    );
  return rows.map((r) => ({ blocksFrom: new Date(r.s), blocksUntil: new Date(r.e) }));
}

