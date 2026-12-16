import { isValidTimeZone } from '../consent/quiet-hours';
import type { BusinessHours, Weekday } from '../settings/hours';

// SPEC-2-01. Pure slot computation: no database, no clock (callers pass `now`, so tests freeze it).
// Instants stay instants; wall-clock rules are read in the resource's time zone. A nonexistent local
// time (spring forward) never appears as an instant, so it is never offered. A repeated local time
// (fall back) is offered once, at its first occurrence.

export type EngineRule = {
  weekday: number; // ISO, Monday 1
  startTime: string; // HH:MM[:SS]
  endTime: string;
  effectiveFrom?: string | null; // YYYY-MM-DD
  effectiveTo?: string | null;
};
export type EngineException = {
  resourceId: string | null;
  onDate: string; // YYYY-MM-DD, local
  kind: 'closed' | 'custom';
  startTime?: string | null;
  endTime?: string | null;
};
export type EngineService = {
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  slotStepMinutes: number;
  minNoticeMinutes: number;
  maxHorizonDays: number;
};
export type EngineBlock = { blocksFrom: Date; blocksUntil: Date };
export type EngineInput = {
  now: Date;
  from: Date;
  to: Date;
  timezone: string;
  tenantHours: BusinessHours;
  /** All rules of this resource. No rules at all means "follow the tenant business hours". */
  rules: readonly EngineRule[];
  exceptions: readonly EngineException[];
  resourceId: string;
  service: EngineService;
  existing: readonly EngineBlock[];
};

const MIN = 60_000;
const DAYS: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WD: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
const fmtCache = new Map<string, Intl.DateTimeFormat>();

type Local = { date: string; weekday: number; minute: number };
export function localParts(at: Date, tz: string): Local {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit'
    });
    fmtCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: WD[p.weekday] ?? 1,
    minute: Number(p.hour) * 60 + Number(p.minute)
  };
}

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
type Win = readonly [number, number];

function tenantWindows(input: EngineInput, l: Local): Win[] {
  const ex = input.exceptions.filter((e) => e.resourceId === null && e.onDate === l.date);
  if (ex.some((e) => e.kind === 'closed')) return [];
  const custom = ex.filter((e) => e.kind === 'custom' && e.startTime && e.endTime);
  if (custom.length) return custom.map((e) => [toMin(e.startTime!), toMin(e.endTime!)] as Win);
  return (input.tenantHours[DAYS[l.weekday - 1]] ?? []).map((w) => [toMin(w.open), toMin(w.close)]);
}

/** null means the resource adds no restriction (it has no rules and no exceptions of its own). */
function resourceWindows(input: EngineInput, l: Local): Win[] | null {
  const ex = input.exceptions.filter(
    (e) => e.resourceId === input.resourceId && e.onDate === l.date
  );
  if (ex.some((e) => e.kind === 'closed')) return [];
  const custom = ex.filter((e) => e.kind === 'custom' && e.startTime && e.endTime);
  if (custom.length) return custom.map((e) => [toMin(e.startTime!), toMin(e.endTime!)] as Win);
  if (input.rules.length === 0) return null;
  return input.rules
    .filter(
      (r) =>
        r.weekday === l.weekday &&
        (!r.effectiveFrom || r.effectiveFrom <= l.date) &&
        (!r.effectiveTo || r.effectiveTo >= l.date)
    )
    .map((r) => [toMin(r.startTime), toMin(r.endTime)] as Win);
}

/** Can a visit start exactly at `start`? Checks hours, exceptions, notice, horizon and conflicts. */
export function slotFits(input: EngineInput, start: Date): boolean {
  const { service: s, timezone } = input;
  if (!isValidTimeZone(timezone)) return false;
  const startMs = start.getTime();
  const endMs = startMs + s.durationMinutes * MIN;
  if (startMs < input.now.getTime() + s.minNoticeMinutes * MIN) return false;
  if (startMs > input.now.getTime() + s.maxHorizonDays * 86_400_000) return false;
  const a = localParts(start, timezone);
  const b = localParts(new Date(endMs - MIN), timezone);
  if (a.date !== b.date) return false;
  const sm = a.minute;
  const em = b.minute + 1;
  const inside = (ws: readonly Win[]) => ws.some(([o, c]) => sm >= o && em <= c);
  if (!inside(tenantWindows(input, a))) return false;
  const rw = resourceWindows(input, a);
  if (rw && !inside(rw)) return false;
  const blockFrom = startMs - s.bufferBeforeMinutes * MIN;
  const blockUntil = endMs + s.bufferAfterMinutes * MIN;
  return !input.existing.some(
    (e) => blockFrom < e.blocksUntil.getTime() && blockUntil > e.blocksFrom.getTime()
  );
}

/** Candidate start times in [from, to), on the service's step grid. */
export function computeSlots(input: EngineInput): Date[] {
  const { service: s } = input;
  if (!(input.from < input.to) || !isValidTimeZone(input.timezone)) return [];
  const step = s.slotStepMinutes * MIN;
  const last = input.to.getTime() - s.durationMinutes * MIN;
  const out: Date[] = [];
  const seen = new Set<string>();
  for (let at = Math.ceil(input.from.getTime() / step) * step; at <= last; at += step) {
    const d = new Date(at);
    if (!slotFits(input, d)) continue;
    const l = localParts(d, input.timezone);
    const wall = `${l.date}T${l.minute}`;
    if (seen.has(wall)) continue; // repeated local hour: first occurrence only
    seen.add(wall);
    out.push(d);
  }
  return out;
}
