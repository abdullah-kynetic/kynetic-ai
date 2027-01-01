import { describe, expect, it } from 'vitest';
import { appointmentKind, parseHiddenKinds } from '@/components/appointments/appointment-types';
import { calendarHref } from '@/components/appointments/href';
import {
  busyParts,
  visibleRange,
  zonedDateTime,
  zonedInputToIso,
  zonedLocalTime,
  zonedMidnight
} from '@/components/appointments/model';

// SA-05: the same appointments land in the same time slots in the business zone on both sides of a
// daylight saving change. US clocks change on 2026-03-08 and 2026-11-01.
const LA = 'America/Los_Angeles';
const hoursIn = (date: string) => {
  const { start, end } = visibleRange('week', date);
  return (zonedMidnight(end, LA).getTime() - zonedMidnight(start, LA).getTime()) / 3_600_000;
};

describe('calendar across daylight saving', () => {
  it('a week that loses or gains an hour is read as 167 or 169 hours', () => {
    expect(hoursIn('2026-03-04')).toBe(167);
    expect(hoursIn('2026-10-28')).toBe(169);
    expect(hoursIn('2026-06-10')).toBe(168);
  });

  it('9 AM stays 9 AM before and after, although the instant moves by an hour', () => {
    for (const [day, utc] of [
      ['2026-03-06', '2026-03-06T17:00:00.000Z'],
      ['2026-03-09', '2026-03-09T16:00:00.000Z'],
      ['2026-10-30', '2026-10-30T16:00:00.000Z'],
      ['2026-11-02', '2026-11-02T17:00:00.000Z']
    ] as const) {
      expect(zonedLocalTime(day, 9 * 60, LA).toISOString()).toBe(utc);
      expect(zonedDateTime(utc, LA)).toMatchObject({ date: day, minutes: 9 * 60 });
    }
  });

  it('the booking form reads its wall time in the business zone, not the machine zone', () => {
    expect(zonedInputToIso('2026-03-06T09:00', LA)).toBe('2026-03-06T17:00:00.000Z');
    expect(zonedInputToIso('2026-03-09T09:00', LA)).toBe('2026-03-09T16:00:00.000Z');
    expect(zonedInputToIso('2026-03-09T09:00', 'America/Chicago')).toBe('2026-03-09T14:00:00.000Z');
    expect(zonedInputToIso('', LA)).toBe('');
  });

  it('busy time is split by business day and sits in its own hour row', () => {
    const block = {
      startsAt: zonedLocalTime('2026-03-07', 22 * 60, LA).toISOString(),
      endsAt: zonedLocalTime('2026-03-09', 10 * 60, LA).toISOString()
    };
    expect(busyParts([block], ['2026-03-07', '2026-03-08', '2026-03-09'], LA)).toEqual([
      { day: '2026-03-07', hour: 19, label: '10:00 PM to 12:00 AM' },
      { day: '2026-03-08', hour: 6, label: 'all day' },
      { day: '2026-03-09', hour: 6, label: '12:00 AM to 10:00 AM' }
    ]);
    expect(busyParts([block], ['2026-03-10'], LA)).toEqual([]);
  });
});

describe('appointment types and links', () => {
  it('types come from who or what booked it', () => {
    expect(appointmentKind({ bookedBy: 'user', source: 'staff' })).toBe('team');
    expect(appointmentKind({ bookedBy: 'alex', source: 'staff' })).toBe('phone');
    expect(appointmentKind({ bookedBy: 'client_portal', source: 'public_page' })).toBe('online');
    expect(appointmentKind({ bookedBy: 'automation', source: 'api' })).toBe('auto');
  });

  it('hidden types round trip through the address and ignore unknown words', () => {
    expect(parseHiddenKinds('online,nonsense,team')).toEqual(['team', 'online']);
    expect(parseHiddenKinds(undefined)).toEqual([]);
    expect(calendarHref('week', '2026-03-04', ['phone'], { panel: true })).toBe(
      '?view=week&date=2026-03-04&hide=phone&panel=open'
    );
  });
});
