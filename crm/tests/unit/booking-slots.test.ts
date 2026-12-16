import { describe, expect, it } from 'vitest';
import { describeSlot, groupSlotsByDay, zoneDiffers } from '@/components/booking/slots';

describe('public booking picker helpers', () => {
  it('SPEC-2-02-A10 groups slots by the business day, not the UTC day', () => {
    // 03:30 UTC on Dec 17 is 21:30 on Dec 16 in Chicago.
    const days = groupSlotsByDay(
      ['2026-12-17T03:30:00Z', '2026-12-16T15:00:00Z'],
      'America/Chicago'
    );
    expect(days.map((d) => d.date)).toEqual(['2026-12-16', '2026-12-16'].slice(0, 1));
    expect(days[0]!.slots.map((s) => s.label)).toEqual(['9:00 AM', '9:30 PM']);
  });
  it('SPEC-2-02-A10 shows the zone abbreviation', () => {
    expect(describeSlot('2026-12-16T20:30:00Z', 'America/Chicago')).toBe(
      'Wednesday, December 16 at 2:30 PM CST'
    );
  });
  it('SPEC-2-02-A10 flags a different visitor zone only when the clock differs', () => {
    expect(zoneDiffers('2026-12-16T20:30:00Z', 'America/Chicago', 'America/Chicago')).toBe(false);
    expect(zoneDiffers('2026-12-16T20:30:00Z', 'America/Chicago', 'America/Los_Angeles')).toBe(
      true
    );
  });
});
