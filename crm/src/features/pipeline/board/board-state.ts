import type { BoardDeal } from '@/server/deals/pipelines';

// Pure helpers behind the kanban board (F-16). Columns are keyed by stage id; a column's cards are
// in position order. Nothing here touches the network, so every rule is a plain unit test.

export type Columns = Record<string, BoardDeal[]>;

/** Where a card sits: its stage and the card it follows (null = top of the column). */
export type Spot = { stageId: string; afterDealId: string | null };

export function locate(cols: Columns, dealId: string): { stageId: string; index: number } | null {
  for (const [stageId, deals] of Object.entries(cols)) {
    const index = deals.findIndex((d) => d.id === dealId);
    if (index !== -1) return { stageId, index };
  }
  return null;
}

export function spotOf(cols: Columns, dealId: string): Spot | null {
  const at = locate(cols, dealId);
  if (!at) return null;
  const before = cols[at.stageId]![at.index - 1];
  return { stageId: at.stageId, afterDealId: before?.id ?? null };
}

export const sameSpot = (a: Spot | null, b: Spot | null) =>
  a !== null && b !== null && a.stageId === b.stageId && a.afterDealId === b.afterDealId;

/**
 * Where a keyboard drag drops a card: over a column it goes to the bottom; over a card in another
 * column it goes above that card; within its own column it takes that card's place.
 */
export function dropSpot(
  cols: Columns,
  dealId: string,
  overId: string
): { stageId: string; afterDealId?: string | null } | null {
  if (cols[overId]) {
    return spotOf(cols, dealId)?.stageId === overId ? null : { stageId: overId };
  }
  const from = locate(cols, dealId);
  const over = locate(cols, overId);
  if (!from || !over || overId === dealId) return null;
  const down = from.stageId === over.stageId && from.index < over.index;
  const before = cols[over.stageId]![over.index - 1];
  return { stageId: over.stageId, afterDealId: down ? overId : (before?.id ?? null) };
}

/**
 * Moves a card to `stageId`, right after `afterDealId` (null = top). Leave `afterDealId` undefined
 * to drop it at the bottom, which is what the "Move to stage" menu does.
 */
export function moveCard(
  cols: Columns,
  dealId: string,
  stageId: string,
  afterDealId?: string | null
): Columns {
  const at = locate(cols, dealId);
  const target = cols[stageId];
  if (!at || !target) return cols;
  const card = { ...cols[at.stageId]![at.index]!, stageId };
  const next: Columns = { ...cols };
  next[at.stageId] = cols[at.stageId]!.filter((d) => d.id !== dealId);
  const column = [...(next[stageId] ?? [])];
  let index = column.length;
  if (afterDealId === null) index = 0;
  else if (afterDealId !== undefined) {
    const i = column.findIndex((d) => d.id === afterDealId);
    if (i !== -1) index = i + 1;
  }
  column.splice(index, 0, card);
  next[stageId] = column;
  return next;
}

export function columnStats(deals: BoardDeal[]): { count: number; totalCents: number } {
  return { count: deals.length, totalCents: deals.reduce((sum, d) => sum + d.valueCents, 0) };
}

/** Cards a column renders before "Show more", so a board with hundreds of deals stays light (P5). */
export const COLUMN_PAGE = 5;

export type Limits = Record<string, number>;

/**
 * What the board renders: each column's first cards, plus any pinned card further down (one just
 * moved there from a menu, so it does not vanish).
 */
export function windowColumns(cols: Columns, limits: Limits, pinned: Set<string>): Columns {
  return Object.fromEntries(
    Object.entries(cols).map(([stageId, deals]) => {
      const limit = limits[stageId] ?? COLUMN_PAGE;
      return [stageId, deals.filter((d, i) => i < limit || pinned.has(d.id))];
    })
  );
}

/**
 * Puts a drag's new visible order back into the full columns. Cards that were not shown stay under
 * the visible ones, and above a pinned card from further down. Each column's limit follows what it
 * now shows, so a card dropped at the end of a column does not slip out of view.
 */
export function mergeWindow(
  full: Columns,
  limits: Limits,
  pinned: Set<string>,
  visible: Columns
): { columns: Columns; limits: Limits } {
  const shown = new Set<string>();
  const below = new Set<string>();
  for (const [stageId, deals] of Object.entries(full)) {
    deals.forEach((d, i) => {
      if (i < (limits[stageId] ?? COLUMN_PAGE)) shown.add(d.id);
      else if (pinned.has(d.id)) below.add(d.id);
    });
  }
  const columns: Columns = {};
  const next: Limits = {};
  for (const [stageId, deals] of Object.entries(full)) {
    const now = (visible[stageId] ?? []).map((d) =>
      d.stageId === stageId ? d : { ...d, stageId }
    );
    const cut = now.findIndex((d) => below.has(d.id));
    const head = cut === -1 ? now : now.slice(0, cut);
    const hidden = deals.filter((d) => !shown.has(d.id) && !below.has(d.id));
    columns[stageId] = [...head, ...hidden, ...now.slice(head.length)];
    next[stageId] = head.length;
  }
  return { columns, limits: next };
}
