import { describe, expect, it } from 'vitest';
import { firstConflict, hourStarts, layoutOverlaps } from '@/components/calendar/layout';

const at = (h: number, m = 0) => Date.UTC(2026, 11, 16, h, m);

describe('calendar layout', () => {
  it('SPEC-2-04-A1 overlapping cards lay out in columns', () => {
    const placed = layoutOverlaps([
      { id: 'a', startMs: at(9), endMs: at(10) },
      { id: 'b', startMs: at(9, 30), endMs: at(10, 30) },
      { id: 'c', startMs: at(11), endMs: at(12) }
    ]);
    const get = (id: string) => placed.find((p) => p.id === id)!;
    expect(get('a')).toMatchObject({ column: 0, columns: 2 });
    expect(get('b')).toMatchObject({ column: 1, columns: 2 });
    expect(get('c')).toMatchObject({ column: 0, columns: 1 });
  });

  it('SPEC-2-04-A1 a chain of overlaps shares one column count', () => {
    const placed = layoutOverlaps([
      { id: 'a', startMs: at(9), endMs: at(10) },
      { id: 'b', startMs: at(9, 30), endMs: at(11) },
      { id: 'c', startMs: at(10, 15), endMs: at(11, 30) }
    ]);
    expect(new Set(placed.map((p) => p.columns)).size).toBe(1);
    expect(placed.find((p) => p.id === 'c')!.column).toBe(0);
  });

  it('SPEC-2-04-A1 DST days have 23 or 25 hour rows', () => {
    expect(hourStarts('2026-03-08', 'America/Chicago')).toHaveLength(23);
    expect(hourStarts('2026-11-01', 'America/Chicago')).toHaveLength(25);
    expect(hourStarts('2026-06-10', 'America/Chicago')).toHaveLength(24);
  });

  it('SPEC-2-04-A3 finds the appointment a drop would overlap, ignoring itself', () => {
    const others = [
      { id: 'a', startMs: at(9), endMs: at(10) },
      { id: 'b', startMs: at(13), endMs: at(14) }
    ];
    expect(firstConflict({ id: 'x', startMs: at(9, 30), endMs: at(10, 30) }, others)?.id).toBe('a');
    expect(
      firstConflict({ id: 'a', startMs: at(9, 30), endMs: at(10, 30) }, others)
    ).toBeUndefined();
    expect(firstConflict({ id: 'x', startMs: at(10), endMs: at(11) }, others)).toBeUndefined();
  });
});

describe('agenda view model', () => {
  it('SPEC-2-04 agenda covers 14 days and shifts by 14', async () => {
    const { parseCalendarView, visibleRange, shiftAnchor } =
      await import('@/components/appointments/model');
    expect(parseCalendarView('agenda')).toBe('agenda');
    expect(visibleRange('agenda', '2026-12-16')).toEqual({
      start: '2026-12-16',
      end: '2026-12-30'
    });
    expect(shiftAnchor('agenda', '2026-12-16', 1)).toBe('2026-12-30');
  });
});
