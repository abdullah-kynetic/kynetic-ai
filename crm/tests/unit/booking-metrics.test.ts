import { describe, expect, it } from 'vitest';
import {
  computeBookingMetrics,
  localDate,
  localRange,
  percentile,
  weekKey,
  type AppointmentFact,
  type ContactFact
} from '@/server/booking-analytics/metrics';

// SPEC-2-09: the pure part of booking analytics. Facts in, rows out, no clock and no database.

const contact = (over: Partial<ContactFact> = {}): ContactFact => ({
  source: 'google',
  createdAt: new Date('2030-03-04T15:00:00Z'),
  booked: false,
  firstContactAt: null,
  service: null,
  resource: null,
  ...over
});
const appt = (over: Partial<AppointmentFact> = {}): AppointmentFact => ({
  status: 'completed',
  endsAt: new Date('2030-03-05T15:00:00Z'),
  source: 'google',
  service: 'Estimate',
  resource: 'Sam',
  ...over
});
const at = (created: Date, sec: number) => new Date(created.getTime() + sec * 1000);

describe('SPEC-2-09 booking metrics (pure)', () => {
  it('SPEC-2-09-A1 booked rate, no-show rate and time to first contact follow the formulas', () => {
    const created = new Date('2030-03-04T15:00:00Z');
    const contacts = [
      contact({ booked: true, firstContactAt: at(created, 60) }),
      contact({ booked: true, firstContactAt: at(created, 120) }),
      contact({ booked: false, firstContactAt: at(created, 180) }),
      contact({ booked: false, firstContactAt: at(created, 240) }),
      contact({ booked: false, firstContactAt: at(created, 600) }),
      contact({ booked: false, firstContactAt: null }),
      contact({ booked: true, firstContactAt: null }),
      contact({ booked: false, firstContactAt: null })
    ];
    const appointments = [
      appt({ status: 'completed' }),
      appt({ status: 'completed' }),
      appt({ status: 'completed' }),
      appt({ status: 'no_show' }),
      appt({ status: 'completed' })
    ];
    const r = computeBookingMetrics(contacts, appointments, { groupBy: 'source', timezone: 'UTC' });
    expect(r.total).toMatchObject({
      key: 'All',
      contacts: 8,
      booked: 3,
      bookedRate: 37.5,
      appointments: 5,
      noShows: 1,
      noShowRate: 20,
      smallSample: false
    });
    // first contact seconds 60, 120, 180, 240, 600: median 180, p90 is 240 + 0.6 * 360 = 456
    expect(r.total.ttfcMedianSec).toBe(180);
    expect(r.total.ttfcP90Sec).toBeCloseTo(456, 6);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ key: 'google', contacts: 8, booked: 3 });
  });

  it('SPEC-2-09-A1 a zero denominator gives n/a, never 0%', () => {
    const contacts = Array.from({ length: 6 }, () => contact());
    const r = computeBookingMetrics(contacts, [], { groupBy: 'source', timezone: 'UTC' });
    expect(r.total.appointments).toBe(0);
    expect(r.total.noShowRate).toBeNull();
    expect(r.total.bookedRate).toBe(0);
    expect(r.total.ttfcMedianSec).toBeNull();
    expect(r.total.ttfcP90Sec).toBeNull();
    const empty = computeBookingMetrics([], [], { groupBy: 'source', timezone: 'UTC' });
    expect(empty.rows).toEqual([]);
    expect(empty.total).toMatchObject({ contacts: 0, bookedRate: null, noShowRate: null });
  });

  it('SPEC-2-09-A1 median and p90 interpolate like percentile_cont', () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([42], 0.9)).toBe(42);
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([40, 10, 30, 20], 0.9)).toBeCloseTo(37, 6);
  });

  it('SPEC-2-09-A1 only completed and no-show appointments count toward the no-show rate', () => {
    const r = computeBookingMetrics(
      [],
      [
        ...Array.from({ length: 4 }, () => appt({ status: 'completed' })),
        appt({ status: 'no_show' }),
        appt({ status: 'scheduled' }),
        appt({ status: 'cancelled' })
      ],
      { groupBy: 'source', timezone: 'UTC' }
    );
    expect(r.total).toMatchObject({ appointments: 5, noShows: 1, noShowRate: 20 });
  });

  it('SPEC-2-09-A4 day ranges and week buckets follow the tenant timezone, across the DST change', () => {
    const tz = 'America/Denver';
    // 2030-03-10 is the spring-forward day in Denver: midnight is UTC-7, the next midnight is UTC-6.
    const r = localRange('2030-03-10', '2030-03-10', tz);
    expect(r.from.toISOString()).toBe('2030-03-10T07:00:00.000Z');
    expect(r.to.toISOString()).toBe('2030-03-11T06:00:00.000Z');
    expect(r.to.getTime() - r.from.getTime()).toBe(23 * 3_600_000);
    // 2030-11-03 is fall back: a 25 hour local day.
    const fall = localRange('2030-11-03', '2030-11-03', tz);
    expect(fall.to.getTime() - fall.from.getTime()).toBe(25 * 3_600_000);

    // 05:30 UTC on the 11th is still the 10th in Denver, so it lands on that local day.
    expect(localDate(new Date('2030-03-11T05:30:00Z'), tz)).toBe('2030-03-10');
    expect(localDate(new Date('2030-03-11T06:30:00Z'), tz)).toBe('2030-03-11');
    expect(localDate(new Date('2030-03-11T05:30:00Z'), 'UTC')).toBe('2030-03-11');
    // Weeks start on Monday, local date. Sunday the 10th belongs to the week of Monday the 4th.
    expect(weekKey(new Date('2030-03-11T05:30:00Z'), tz)).toBe('2030-03-04');
    expect(weekKey(new Date('2030-03-11T06:30:00Z'), tz)).toBe('2030-03-11');

    const contacts = [
      contact({ createdAt: new Date('2030-03-11T05:30:00Z') }),
      contact({ createdAt: new Date('2030-03-11T06:30:00Z') })
    ];
    const byWeek = computeBookingMetrics(contacts, [], { groupBy: 'week', timezone: tz });
    expect(byWeek.rows.map((x) => [x.key, x.contacts])).toEqual([
      ['2030-03-04', 1],
      ['2030-03-11', 1]
    ]);
  });

  it('SPEC-2-09-A4 a bad range or a range over 366 days is refused', () => {
    expect(() => localRange('2030-03-10', '2030-03-09', 'UTC')).toThrow(RangeError);
    expect(() => localRange('2030-02-30', '2030-03-09', 'UTC')).toThrow(RangeError);
    expect(() => localRange('2030-01-01', '2031-01-02', 'UTC')).toThrow(RangeError);
    expect(() => localRange('2028-01-01', '2028-12-31', 'UTC')).not.toThrow();
  });
});
