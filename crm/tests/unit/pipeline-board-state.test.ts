import { describe, expect, it } from 'vitest';
import {
  COLUMN_PAGE,
  dropSpot,
  columnStats,
  mergeWindow,
  moveCard,
  sameSpot,
  spotOf,
  windowColumns,
  type Columns
} from '@/features/pipeline/board/board-state';
import { readBoardFilters, readBoardView } from '@/features/pipeline/board/search-params';
import type { BoardDeal } from '@/server/deals/pipelines';

const deal = (id: string, stageId: string, valueCents: number): BoardDeal => ({
  id,
  title: id,
  valueCents,
  serviceType: null,
  expectedClose: null,
  ownerId: null,
  source: null,
  stageId,
  position: id,
  createdAt: ''
});
const start = (): Columns => ({
  s1: [deal('a', 's1', 100_000), deal('b', 's1', 250_000)],
  s2: [deal('c', 's2', 50_000)],
  s3: []
});

describe('M2-02 kanban state (F-16)', () => {
  it('moves a card to another stage right after a given card', () => {
    const next = moveCard(start(), 'a', 's2', 'c');
    expect(next.s1!.map((d) => d.id)).toEqual(['b']);
    expect(next.s2!.map((d) => d.id)).toEqual(['c', 'a']);
    expect(next.s2![1]!.stageId).toBe('s2');
  });
  it('puts a card at the top with null and at the bottom when omitted', () => {
    expect(moveCard(start(), 'a', 's2', null).s2!.map((d) => d.id)).toEqual(['a', 'c']);
    expect(moveCard(start(), 'a', 's2').s2!.map((d) => d.id)).toEqual(['c', 'a']);
  });
  it('reorders inside one column', () => {
    expect(moveCard(start(), 'b', 's1', null).s1!.map((d) => d.id)).toEqual(['b', 'a']);
  });
  it('column count and dollar total follow a move', () => {
    const next = moveCard(start(), 'b', 's3');
    expect(columnStats(next.s1!)).toEqual({ count: 1, totalCents: 100_000 });
    expect(columnStats(next.s3!)).toEqual({ count: 1, totalCents: 250_000 });
  });
  it('undo is the opposite move: the previous spot restores the original order', () => {
    const before = start();
    const from = spotOf(before, 'a')!;
    const moved = moveCard(before, 'a', 's2', 'c');
    expect(sameSpot(from, spotOf(moved, 'a'))).toBe(false);
    const undone = moveCard(moved, 'a', from.stageId, from.afterDealId);
    expect(undone).toEqual(before);
  });
  it('ignores unknown cards and stages', () => {
    const cols = start();
    expect(moveCard(cols, 'zzz', 's2')).toBe(cols);
    expect(moveCard(cols, 'a', 'nope')).toBe(cols);
  });
});

describe('M2-02 board filters from the URL', () => {
  it('keeps a valid owner and source and drops a malformed owner', () => {
    const owner = '11111111-1111-4111-8111-111111111111';
    expect(readBoardFilters({ owner, source: 'Google' })).toEqual({
      ownerId: owner,
      source: 'Google'
    });
    expect(readBoardFilters({ owner: 'not-a-uuid' })).toEqual({});
    expect(readBoardFilters({})).toEqual({});
  });
});

describe('SA-03 card window (P5)', () => {
  const ids = (cols: Columns, stage: string) => cols[stage]!.map((d) => d.id);
  const many = (): Columns => ({
    s1: Array.from({ length: COLUMN_PAGE + 3 }, (_, i) => deal(`a${i}`, 's1', 100)),
    s2: Array.from({ length: COLUMN_PAGE + 3 }, (_, i) => deal(`b${i}`, 's2', 100))
  });
  const none = new Set<string>();

  it('renders the first page of each column, and a pinned card from further down', () => {
    expect(windowColumns(many(), {}, none).s1).toHaveLength(COLUMN_PAGE);
    const pinned = windowColumns(many(), {}, new Set([`a${COLUMN_PAGE + 1}`]));
    expect(ids(pinned, 's1').at(-1)).toBe(`a${COLUMN_PAGE + 1}`);
    expect(pinned.s1).toHaveLength(COLUMN_PAGE + 1);
  });

  it('keeps hidden cards under a card dragged to the end of a column, which stays in view', () => {
    const full = many();
    const visible = windowColumns(full, {}, none);
    const dragged = visible.s1![0]!;
    const { columns, limits } = mergeWindow(full, {}, none, {
      s1: visible.s1!.slice(1),
      s2: [...visible.s2!, dragged]
    });
    expect(ids(columns, 's2')[COLUMN_PAGE]).toBe(dragged.id);
    expect(columns.s2![COLUMN_PAGE]!.stageId).toBe('s2');
    expect(spotOf(columns, dragged.id)).toEqual({
      stageId: 's2',
      afterDealId: `b${COLUMN_PAGE - 1}`
    });
    expect(columns.s1).toHaveLength(COLUMN_PAGE + 2);
    expect(columns.s2).toHaveLength(COLUMN_PAGE + 4);
    // No hidden card appears in the column the drag left, and the moved card is still shown.
    expect(ids(windowColumns(columns, limits, none), 's1')).not.toContain(`a${COLUMN_PAGE}`);
    expect(ids(windowColumns(columns, limits, none), 's2')).toContain(dragged.id);
  });

  it('keeps a pinned card at the bottom, under the hidden ones', () => {
    const full = many();
    const pinned = new Set([`a${COLUMN_PAGE + 2}`]);
    const { columns } = mergeWindow(full, {}, pinned, windowColumns(full, {}, pinned));
    expect(ids(columns, 's1')).toEqual(ids(full, 's1'));
  });

  it('reads the view from the address, and anything else is the board', () => {
    expect(readBoardView({ view: 'table' })).toBe('table');
    expect(readBoardView({ view: 'list' })).toBe('board');
    expect(readBoardView({})).toBe('board');
  });
});

describe('SA-03 keyboard drop', () => {
  const cols: Columns = {
    s1: [deal('a', 's1', 1), deal('b', 's1', 1), deal('c', 's1', 1)],
    s2: [deal('d', 's2', 1)],
    s3: []
  };

  it('goes to the bottom of a column, above a card in another column, or takes its place', () => {
    expect(dropSpot(cols, 'a', 's3')).toEqual({ stageId: 's3' });
    expect(dropSpot(cols, 'a', 'd')).toEqual({ stageId: 's2', afterDealId: null });
    expect(dropSpot(cols, 'a', 'c')).toEqual({ stageId: 's1', afterDealId: 'c' });
    expect(dropSpot(cols, 'c', 'b')).toEqual({ stageId: 's1', afterDealId: 'a' });
  });

  it('does nothing when dropped where it started', () => {
    expect(dropSpot(cols, 'a', 's1')).toBeNull();
    expect(dropSpot(cols, 'a', 'a')).toBeNull();
  });
});
