/**
 * Calendar math for the Command Center. Everything is a plain `YYYY-MM-DD` day in America/Chicago
 * (DST included), never a UTC day. Weeks run Monday to Sunday. No database access here.
 */
export const COMMAND_CENTER_TZ = 'America/Chicago';

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: COMMAND_CENTER_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
});

/** The Chicago calendar day an instant falls on. */
export function chicagoDay(instant: Date | string): string {
  return dayFormat.format(typeof instant === 'string' ? new Date(instant) : instant);
}

function parts(day: string): [number, number, number] {
  if (!DAY_RE.test(day)) throw new Error('invalid_day');
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return [y, m, d];
}

const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const [y, m, d] = parts(day);
  return fmt(Date.UTC(y, m - 1, d + n));
}

/** 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(day: string): number {
  const [y, m, d] = parts(day);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function monthStart(day: string): string {
  const [y, m] = parts(day);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-01`;
}

export function addMonths(monthStartDay: string, n: number): string {
  const [y, m] = parts(monthStartDay);
  return fmt(Date.UTC(y, m - 1 + n, 1));
}

/** Monday of the week containing the day. */
export function weekStart(day: string): string {
  return addDays(day, -((weekdayOf(day) + 6) % 7));
}

export type PeriodKind = 'day' | 'week' | 'month';
export type Period = { kind: PeriodKind; start: string; endExclusive: string };

export function periodOf(kind: PeriodKind, day: string): Period {
  if (kind === 'day') return { kind, start: day, endExclusive: addDays(day, 1) };
  if (kind === 'week') {
    const start = weekStart(day);
    return { kind, start, endExclusive: addDays(start, 7) };
  }
  const start = monthStart(day);
  return { kind, start, endExclusive: addMonths(start, 1) };
}

export function previousPeriod(p: Period): Period {
  if (p.kind === 'day') return periodOf('day', addDays(p.start, -1));
  if (p.kind === 'week') return periodOf('week', addDays(p.start, -7));
  return periodOf('month', addMonths(p.start, -1));
}

/** The UTC instant at which a Chicago day starts (midnight there). DST safe. */
export function chicagoDayStartUtc(day: string): Date {
  const [y, m, d] = parts(day);
  const guess = Date.UTC(y, m - 1, d);
  // Offset at the guess, then again at the corrected instant (handles the DST switch hour).
  const off = (instant: number) => {
    const p = new Intl.DateTimeFormat('en-US', {
      timeZone: COMMAND_CENTER_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(instant));
    const v = Object.fromEntries(
      p.filter((x) => x.type !== 'literal').map((x) => [x.type, x.value])
    );
    const wall = Date.UTC(+v.year!, +v.month! - 1, +v.day!, +v.hour!, +v.minute!, +v.second!);
    return Math.round((wall - instant) / 60_000);
  };
  const first = guess - off(guess) * 60_000;
  return new Date(guess - off(first) * 60_000);
}

export type Cadence = 'daily' | 'weekly' | 'monthly';
export type RepeatRule = {
  cadence: Cadence;
  /** 0 (Sunday) to 6 (Saturday), for weekly. */
  weekdays: readonly number[];
  /** 1 to 31, for monthly. A short month uses its last day. */
  monthDay: number | null;
};

export function validateRule(rule: RepeatRule): string | null {
  if (rule.cadence === 'weekly') {
    if (rule.weekdays.length < 1) return 'Pick at least one weekday.';
    if (!rule.weekdays.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))
      return 'Weekdays must be 0 to 6.';
  }
  if (rule.cadence === 'monthly') {
    if (
      rule.monthDay === null ||
      !Number.isInteger(rule.monthDay) ||
      rule.monthDay < 1 ||
      rule.monthDay > 31
    )
      return 'Pick a day of the month from 1 to 31.';
  }
  return null;
}

export function cadencePeriodKind(cadence: Cadence): PeriodKind {
  return cadence === 'daily' ? 'day' : cadence === 'weekly' ? 'week' : 'month';
}

/** The days inside one period on which the rule produces a task. Sorted. */
export function occurrencesInPeriod(rule: RepeatRule, period: Period): string[] {
  if (rule.cadence === 'daily') return [period.start];
  if (rule.cadence === 'weekly') {
    const out: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(period.start, i);
      if (rule.weekdays.includes(weekdayOf(day))) out.push(day);
    }
    return out;
  }
  const [y, m] = parts(period.start);
  const dom = Math.min(rule.monthDay ?? 1, daysInMonth(y, m));
  return [`${period.start.slice(0, 8)}${String(dom).padStart(2, '0')}`];
}

export const MAX_CATCH_UP_PERIODS = 12;

/**
 * Which tasks should exist for a template right now.
 *
 * A template fills a whole period at the start of that period (a day, a Monday-to-Sunday week, a
 * month). `lastPeriodStart` is the start of the last period it filled. Daily tasks never backfill:
 * a missed day is simply not made, and any unfinished earlier copy is already carried over as
 * overdue. Weekly and monthly periods that were missed (nobody opened the portal) are filled up to
 * MAX_CATCH_UP_PERIODS back, but never earlier than the day the template was made, so a task made on
 * a Thursday does not invent a Monday.
 */
export function plannedOccurrences(args: {
  rule: RepeatRule;
  createdOn: string;
  lastPeriodStart: string | null;
  today: string;
}): { periodStarts: string[]; dueDays: string[] } {
  const kind = cadencePeriodKind(args.rule.cadence);
  const current = periodOf(kind, args.today);
  if (kind === 'day') {
    if (args.today < args.createdOn) return { periodStarts: [], dueDays: [] };
    if (args.lastPeriodStart === current.start) return { periodStarts: [], dueDays: [] };
    return { periodStarts: [current.start], dueDays: [current.start] };
  }
  const firstPeriod = periodOf(kind, args.createdOn).start;
  const periods: Period[] = [];
  let p = current;
  while (periods.length < MAX_CATCH_UP_PERIODS) {
    if (p.start < firstPeriod) break;
    if (args.lastPeriodStart !== null && p.start <= args.lastPeriodStart) break;
    periods.unshift(p);
    p = previousPeriod(p);
  }
  const dueDays: string[] = [];
  for (const period of periods) {
    for (const day of occurrencesInPeriod(args.rule, period)) {
      if (day >= args.createdOn) dueDays.push(day);
    }
  }
  return { periodStarts: periods.map((x) => x.start), dueDays };
}
