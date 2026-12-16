import { describe, expect, it } from 'vitest';
import { checkWindow, DEFAULT_WINDOW, intersect } from '@/server/consent/quiet-hours';

// SPEC-1-09-A1: open and closed at the boundaries, six zones, both daylight saving changes (2026).
const zones = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'Pacific/Honolulu'
];

/** UTC instant of local wall-clock hh:mm on a date, found by searching the minute grid around it. */
function localInstant(date: string, hhmm: string, tz: string): Date {
  const want = `${date} ${hhmm}`;
  const fmt = new Intl.DateTimeFormat('sv-SE', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
  const base = Date.parse(`${date}T${hhmm}:00Z`);
  for (let h = -14; h <= 14; h += 1) {
    const t = new Date(base + h * 3_600_000);
    if (fmt.format(t).replace(',', '') === want) return t;
  }
  throw new Error('no instant');
}

describe('SPEC-1-09-A1 window boundaries across zones and DST', () => {
  const dates = ['2026-03-07', '2026-03-09', '2026-10-31', '2026-11-02', '2026-07-15'];
  for (const tz of zones) {
    for (const date of dates) {
      it(`SPEC-1-09-A1: ${tz} on ${date}`, () => {
        expect(checkWindow(localInstant(date, '07:59', tz), tz).open).toBe(false);
        expect(checkWindow(localInstant(date, '08:00', tz), tz).open).toBe(true);
        expect(checkWindow(localInstant(date, '20:59', tz), tz).open).toBe(true);
        const closed = checkWindow(localInstant(date, '21:00', tz), tz);
        expect(closed.open).toBe(false);
      });
    }
  }
  it('SPEC-1-09-A1: a narrowed tenant window is the stricter of the two and never wider', () => {
    const narrowed = intersect(DEFAULT_WINDOW, { startMinute: 540, endMinute: 1080 });
    expect(narrowed).toEqual({ startMinute: 540, endMinute: 1080 });
    const wider = intersect(DEFAULT_WINDOW, { startMinute: 420, endMinute: 1320 });
    expect(wider).toEqual(DEFAULT_WINDOW);
  });
});
