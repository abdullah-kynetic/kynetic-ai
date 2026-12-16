import { describe, expect, it } from 'vitest';
import {
  computeSlots,
  localParts,
  slotFits,
  type EngineInput
} from '@/server/appointments/availability-engine';

const allDay = { open: '00:00', close: '23:59' };
const workWeek = (w = { open: '09:00', close: '17:00' }) => ({
  mon: [w],
  tue: [w],
  wed: [w],
  thu: [w],
  fri: [w]
});
const base = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: new Date('2027-01-01T00:00:00Z'),
  from: new Date('2027-03-01T00:00:00Z'),
  to: new Date('2027-03-02T00:00:00Z'),
  timezone: 'UTC',
  tenantHours: workWeek(),
  rules: [],
  exceptions: [],
  resourceId: 'r1',
  service: {
    durationMinutes: 60,
    bufferBeforeMinutes: 0,
    bufferAfterMinutes: 0,
    slotStepMinutes: 60,
    minNoticeMinutes: 0,
    maxHorizonDays: 365
  },
  existing: [],
  ...over
});
const labels = (slots: Date[], tz: string) =>
  slots.map((d) => {
    const l = localParts(d, tz);
    return `${l.date} ${String(Math.floor(l.minute / 60)).padStart(2, '0')}:${String(l.minute % 60).padStart(2, '0')}`;
  });

describe('availability engine (SPEC-2-01)', () => {
  it('SPEC-2-01-A2 spring-forward day offers correct local times and never 02:30', () => {
    const tz = 'America/New_York';
    const slots = computeSlots(
      base({
        timezone: tz,
        tenantHours: { sun: [allDay] },
        from: new Date('2027-03-14T00:00:00Z'),
        to: new Date('2027-03-15T06:00:00Z'),
        service: { ...base().service, durationMinutes: 30, slotStepMinutes: 30 }
      })
    );
    const l = labels(slots, tz).filter((x) => x.startsWith('2027-03-14'));
    expect(l).toContain('2027-03-14 01:30');
    expect(l).toContain('2027-03-14 03:00');
    expect(l).not.toContain('2027-03-14 02:00');
    expect(l).not.toContain('2027-03-14 02:30');
  });

  it('SPEC-2-01-A3 fall-back day offers 01:30 once', () => {
    const tz = 'America/New_York';
    const slots = computeSlots(
      base({
        timezone: tz,
        tenantHours: { sun: [allDay] },
        from: new Date('2027-11-07T03:00:00Z'),
        to: new Date('2027-11-07T12:00:00Z'),
        service: { ...base().service, durationMinutes: 30, slotStepMinutes: 30 }
      })
    );
    expect(labels(slots, tz).filter((x) => x === '2027-11-07 01:30')).toHaveLength(1);
  });

  it('SPEC-2-01-A4 minimum notice hides early slots', () => {
    const input = base({
      now: new Date('2027-03-01T08:30:00Z'),
      service: { ...base().service, minNoticeMinutes: 120 }
    });
    const first = computeSlots(input)[0];
    expect(first.toISOString()).toBe('2027-03-01T11:00:00.000Z');
  });

  it('SPEC-2-01-A5 maximum horizon hides far slots', () => {
    const input = base({
      now: new Date('2027-02-27T09:00:00Z'),
      from: new Date('2027-03-01T00:00:00Z'),
      to: new Date('2027-03-10T00:00:00Z'),
      service: { ...base().service, maxHorizonDays: 3 }
    });
    const slots = computeSlots(input);
    expect(slots.length).toBeGreaterThan(0);
    expect(Math.max(...slots.map((s) => s.getTime()))).toBeLessThanOrEqual(
      new Date('2027-03-02T09:00:00Z').getTime()
    );
  });

  it('SPEC-2-01-A6 buffers block neighbours but a booking may end where another block begins', () => {
    const existing = [
      {
        blocksFrom: new Date('2027-03-01T10:00:00Z'),
        blocksUntil: new Date('2027-03-01T11:00:00Z')
      }
    ];
    const input = base({
      existing,
      service: {
        ...base().service,
        bufferBeforeMinutes: 15,
        bufferAfterMinutes: 15,
        slotStepMinutes: 15
      }
    });
    // A 60 min visit with 15 min buffers needs [start-15, start+75). 11:15 start -> block from 11:00: ok.
    expect(slotFits(input, new Date('2027-03-01T11:15:00Z'))).toBe(true);
    expect(slotFits(input, new Date('2027-03-01T11:00:00Z'))).toBe(false);
    // 08:45 start -> block 08:30..10:00 ends exactly where the existing block begins: ok.
    expect(slotFits(input, new Date('2027-03-01T09:00:00Z'))).toBe(false);
    expect(slotFits(input, new Date('2027-03-01T12:00:00Z'))).toBe(true);
  });

  it('SPEC-2-01-A8 exceptions and resource rules change the slot list', () => {
    const day = (i: EngineInput) => labels(computeSlots(i), 'UTC').map((x) => x.slice(11));
    expect(day(base())).toHaveLength(8);
    expect(
      day(base({ exceptions: [{ resourceId: null, onDate: '2027-03-01', kind: 'closed' }] }))
    ).toEqual([]);
    expect(
      day(base({ exceptions: [{ resourceId: 'r1', onDate: '2027-03-01', kind: 'closed' }] }))
    ).toEqual([]);
    expect(
      day(
        base({
          exceptions: [
            {
              resourceId: 'r1',
              onDate: '2027-03-01',
              kind: 'custom',
              startTime: '10:00',
              endTime: '12:00'
            }
          ]
        })
      )
    ).toEqual(['10:00', '11:00']);
    // resource rule 13:00-15:00 intersects tenant 09:00-17:00; Monday = 1
    expect(day(base({ rules: [{ weekday: 1, startTime: '13:00', endTime: '15:00' }] }))).toEqual([
      '13:00',
      '14:00'
    ]);
    // a rule can never widen tenant hours
    expect(
      day(base({ rules: [{ weekday: 1, startTime: '06:00', endTime: '20:00' }] }))
    ).toHaveLength(8);
    // other resource's exception is ignored
    expect(
      day(base({ exceptions: [{ resourceId: 'r2', onDate: '2027-03-01', kind: 'closed' }] }))
    ).toHaveLength(8);
  });
});
