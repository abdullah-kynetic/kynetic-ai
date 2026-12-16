import { describe, expect, it } from 'vitest';
import { planReminderTimes, renderTemplate } from '@/server/appointments/reminders';

describe('reminder plan (SPEC-2-03)', () => {
  it('SPEC-2-03-A9 offsets across a DST change give exact absolute instants and drop past ones', () => {
    // 2027-03-14 09:00 America/New_York is 13:00Z (EDT, after spring forward at 07:00Z).
    const startsAt = new Date('2027-03-14T13:00:00Z');
    const now = new Date('2027-03-13T12:00:00Z');
    const times = planReminderTimes(startsAt, [1440, 120, 120, 5000], now).map((d) =>
      d.toISOString()
    );
    expect(times).toEqual(['2027-03-13T13:00:00.000Z', '2027-03-14T11:00:00.000Z']);
    expect(planReminderTimes(startsAt, [1440], new Date('2027-03-13T14:00:00Z'))).toEqual([]);
  });
  it('renders only whitelisted variables', () => {
    const vars = {
      first_name: 'Ana',
      business: 'AA',
      service: 'Estimate',
      when: 'Mon 9:00',
      link: 'https://x/b/t'
    };
    expect(renderTemplate('Hi {first_name} {secret} at {business} {link}', vars)).toBe(
      'Hi Ana  at AA https://x/b/t'
    );
  });
});
