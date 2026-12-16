// Pure layout helpers for the staff calendar (SPEC-2-04). No React, no dates beyond Intl.
import {
  zonedMidnight,
  addCalendarDays,
} from "@/components/appointments/model";

export type LayoutItem = { id: string; startMs: number; endMs: number };
export type Placed = LayoutItem & { column: number; columns: number };

/**
 * Lays out overlapping cards side by side. Cards that overlap (directly or through a chain) form a
 * cluster; every card in a cluster gets the same column count so widths line up.
 */
export function layoutOverlaps(items: LayoutItem[]): Placed[] {
  const sorted = [...items].sort(
    (a, b) => a.startMs - b.startMs || b.endMs - a.endMs,
  );
  const out: Placed[] = [];
  let cluster: Placed[] = [];
  let clusterEnd = -Infinity;
  const columnEnds: number[] = [];
  const flush = () => {
    const columns = columnEnds.length;
    for (const p of cluster) p.columns = columns;
    out.push(...cluster);
    cluster = [];
    columnEnds.length = 0;
    clusterEnd = -Infinity;
  };
  for (const item of sorted) {
    if (cluster.length && item.startMs >= clusterEnd) flush();
    let column = columnEnds.findIndex((end) => end <= item.startMs);
    if (column === -1) column = columnEnds.length;
    columnEnds[column] = item.endMs;
    clusterEnd = Math.max(clusterEnd, item.endMs);
    cluster.push({ ...item, column, columns: 1 });
  }
  flush();
  return out;
}

/** Start of each local hour on a calendar date. A DST day has 23 or 25 rows, not 24. */
export function hourStarts(isoDate: string, timeZone: string): Date[] {
  const start = zonedMidnight(isoDate, timeZone).getTime();
  const end = zonedMidnight(addCalendarDays(isoDate, 1), timeZone).getTime();
  const rows: Date[] = [];
  for (let t = start; t < end; t += 3_600_000) rows.push(new Date(t));
  return rows;
}

/** True when two half-open ranges overlap. Used for the client-side red shading before a drop. */
export function overlaps(
  a: { startMs: number; endMs: number },
  b: { startMs: number; endMs: number },
) {
  return a.startMs < b.endMs && b.startMs < a.endMs;
}

export function firstConflict<T extends LayoutItem>(
  moving: { id: string; startMs: number; endMs: number },
  others: T[],
): T | undefined {
  return others.find((o) => o.id !== moving.id && overlaps(moving, o));
}
