// SPEC-2-09 (v1): the pure part of booking analytics. The queries in report.ts turn rows into facts;
// everything here is arithmetic and calendar math, so it is tested without a database or a clock.

/** Fewer contacts than this in a group shows counts but no percentage ("Not enough data yet"). */
export const MIN_SAMPLE = 5;
/** Longest range a report may cover, counted in local days, both ends included. */
export const MAX_RANGE_DAYS = 366;

export const GROUP_BY = ['source', 'week', 'service', 'resource'] as const;
export type GroupBy = (typeof GROUP_BY)[number];

/** One contact created in the range. `booked` means an appointment was created within 30 days. */
export type ContactFact = {
  source: string | null;
  createdAt: Date;
  booked: boolean;
  /** First outbound message or call at or after creation; null for inbound-only contacts. */
  firstContactAt: Date | null;
  /** Service and resource of the first booked appointment, when there is one. */
  service: string | null;
  resource: string | null;
};

/** One appointment whose end falls in the range. */
export type AppointmentFact = {
  status: string;
  endsAt: Date;
  /** The source of the appointment's contact (the lead source), not the booking channel. */
  source: string | null;
  service: string | null;
  resource: string | null;
};

export type MetricsRow = {
  key: string;
  contacts: number;
  booked: number;
  bookedRate: number | null;
  appointments: number;
  noShows: number;
  noShowRate: number | null;
  ttfcMedianSec: number | null;
  ttfcP90Sec: number | null;
  /** True when the group has fewer than MIN_SAMPLE contacts. */
  smallSample: boolean;
};

export type BookingMetrics = { groupBy: GroupBy; rows: MetricsRow[]; total: MetricsRow };

export const UNKNOWN_SOURCE = 'Unknown';
const NO_BOOKING = 'No booking';
const NO_SERVICE = 'No service';

/** Percentage with one decimal; null below `min` or with a zero denominator. */
export const rate = (num: number, den: number, min = 1): number | null =>
  den < min || den === 0 ? null : Math.round((num / den) * 1000) / 10;

/** Same interpolation as Postgres percentile_cont. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

// ---- tenant timezone calendar math ----

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const fmtCache = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
    fmtCache.set(tz, f);
  }
  return f;
}

function wallParts(instant: number, tz: string) {
  const p: Record<string, string> = {};
  for (const part of formatter(tz).formatToParts(new Date(instant))) p[part.type] = part.value;
  return { y: +p.year!, m: +p.month!, d: +p.day!, h: +p.hour!, mi: +p.minute!, s: +p.second! };
}

/** Milliseconds the zone is ahead of UTC at that instant. */
function offsetMs(instant: number, tz: string): number {
  const w = wallParts(instant, tz);
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - Math.floor(instant / 1000) * 1000;
}

/** True when the name is a timezone this runtime knows. */
export function isTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The local calendar date, YYYY-MM-DD, of an instant in the zone. */
export function localDate(at: Date, tz: string): string {
  const w = wallParts(at.getTime(), tz);
  return `${w.y}-${pad(w.m)}-${pad(w.d)}`;
}

function parseDate(s: string): number | null {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!);
  const d = new Date(t);
  return d.getUTCFullYear() === +m[1]! &&
    d.getUTCMonth() === +m[2]! - 1 &&
    d.getUTCDate() === +m[3]!
    ? t
    : null;
}

function addDays(date: string, n: number): string {
  return new Date(parseDate(date)! + n * 86_400_000).toISOString().slice(0, 10);
}

/** The instant local midnight starts on that date (or the first local instant, where midnight is skipped). */
export function startOfLocalDay(date: string, tz: string): Date {
  const guess = parseDate(date);
  if (guess === null) throw new RangeError('invalid date');
  let t = guess - offsetMs(guess, tz);
  t = guess - offsetMs(t, tz);
  if (localDate(new Date(t), tz) < date) t += 3_600_000;
  return new Date(t);
}

/** Local dates, both ends included, to a half-open UTC range. Throws RangeError when invalid. */
export function localRange(from: string, to: string, tz: string): { from: Date; to: Date } {
  const f = parseDate(from);
  const t = parseDate(to);
  if (f === null || t === null || t < f) throw new RangeError('invalid range');
  if ((t - f) / 86_400_000 + 1 > MAX_RANGE_DAYS) throw new RangeError('range too long');
  return { from: startOfLocalDay(from, tz), to: startOfLocalDay(addDays(to, 1), tz) };
}

/** The Monday, YYYY-MM-DD, of the local week the instant falls in. */
export function weekKey(at: Date, tz: string): string {
  const day = localDate(at, tz);
  const dow = new Date(parseDate(day)!).getUTCDay();
  return addDays(day, -((dow + 6) % 7));
}

// ---- grouping and totals ----

const sourceKey = (s: string | null) => (s ?? '').trim() || UNKNOWN_SOURCE;

function contactKey(c: ContactFact, by: GroupBy, tz: string): string {
  switch (by) {
    case 'source':
      return sourceKey(c.source);
    case 'week':
      return weekKey(c.createdAt, tz);
    case 'service':
      return c.booked ? c.service || NO_SERVICE : NO_BOOKING;
    case 'resource':
      return c.booked ? c.resource || NO_SERVICE : NO_BOOKING;
  }
}

function appointmentKey(a: AppointmentFact, by: GroupBy, tz: string): string {
  switch (by) {
    case 'source':
      return sourceKey(a.source);
    case 'week':
      return weekKey(a.endsAt, tz);
    case 'service':
      return a.service || NO_SERVICE;
    case 'resource':
      return a.resource || NO_SERVICE;
  }
}

const COUNTED = new Set(['completed', 'no_show']);

function summarize(key: string, contacts: ContactFact[], appts: AppointmentFact[]): MetricsRow {
  const booked = contacts.filter((c) => c.booked).length;
  const done = appts.filter((a) => COUNTED.has(a.status));
  const noShows = done.filter((a) => a.status === 'no_show').length;
  const waits = contacts
    .filter((c) => c.firstContactAt && c.firstContactAt >= c.createdAt)
    .map((c) => (c.firstContactAt!.getTime() - c.createdAt.getTime()) / 1000);
  return {
    key,
    contacts: contacts.length,
    booked,
    bookedRate: rate(booked, contacts.length, MIN_SAMPLE),
    appointments: done.length,
    noShows,
    noShowRate: rate(noShows, done.length, MIN_SAMPLE),
    ttfcMedianSec: percentile(waits, 0.5),
    ttfcP90Sec: percentile(waits, 0.9),
    smallSample: contacts.length < MIN_SAMPLE
  };
}

export function computeBookingMetrics(
  contacts: readonly ContactFact[],
  appointments: readonly AppointmentFact[],
  opts: { groupBy: GroupBy; timezone: string }
): BookingMetrics {
  const { groupBy, timezone } = opts;
  const groups = new Map<string, { c: ContactFact[]; a: AppointmentFact[] }>();
  const bucket = (k: string) => {
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { c: [], a: [] }));
    return g;
  };
  for (const c of contacts) bucket(contactKey(c, groupBy, timezone)).c.push(c);
  for (const a of appointments) {
    if (COUNTED.has(a.status)) bucket(appointmentKey(a, groupBy, timezone)).a.push(a);
  }
  const rows = [...groups].map(([k, g]) => summarize(k, g.c, g.a));
  rows.sort((x, y) =>
    groupBy === 'week'
      ? x.key.localeCompare(y.key)
      : y.contacts - x.contacts || y.appointments - x.appointments || x.key.localeCompare(y.key)
  );
  return { groupBy, rows, total: summarize('All', [...contacts], [...appointments]) };
}
