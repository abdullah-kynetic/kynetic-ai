// S1-14, reworked in S4-F1 (Abdullah 2026-12-23): fee-free cancel only when the client is 60+ days past the
// target go-live date and still not live. A handoff date alone does not count. Target go-live date and early-cancel fee. Pure date math, no I/O. All dates are calendar dates
// (YYYY-MM-DD) so a time zone never moves a boundary day.
export const FEE_FREE_DAYS_PAST_TARGET = 60;

export type CancelInput = {
  targetGoLive: string | null;
  goLiveAt: string | null;
  termStart: string | null;
  termMonths: number | null;
  monthlyCents: number | null;
  cancelDate: string;
};
export type CancelResult =
  | {
      feeFree: true;
      owedCents: 0;
      reason: 'late_go_live';
      daysPastTarget: number;
    }
  | {
      feeFree: false;
      owedCents: number | null;
      reason: 'within_window' | 'no_target' | 'already_live' | 'no_term';
      daysPastTarget: number | null;
      monthsOwed: number | null;
    };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function day(s: string): number {
  if (!DATE.test(s)) throw new Error(`Invalid date: ${s}`);
  const [y, m, d] = s.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d);
  if (new Date(t).getUTCDate() !== d || new Date(t).getUTCMonth() !== m - 1)
    throw new Error(`Invalid date: ${s}`);
  return Math.floor(t / 86400000);
}
export function daysBetween(from: string, to: string): number {
  return day(to) - day(from);
}
/** Whole months from start to date, never counting a partial month. */
function fullMonthsElapsed(start: string, to: string): number {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  let n = (ty - sy) * 12 + (tm - sm);
  if (td < sd) n -= 1;
  return Math.max(0, n);
}
export function monthsOwed(termStart: string, termMonths: number, cancelDate: string): number {
  if (!Number.isInteger(termMonths) || termMonths < 0) throw new Error('Invalid term months');
  return Math.max(0, termMonths - fullMonthsElapsed(termStart, cancelDate));
}

export function earlyCancel(i: CancelInput): CancelResult {
  let days: number | null = null;
  let free: CancelResult['reason'] | null = null;
  if (!i.targetGoLive) free = 'no_target';
  else if (i.goLiveAt && daysBetween(i.goLiveAt, i.cancelDate) >= 0) free = 'already_live';
  if (i.targetGoLive) days = daysBetween(i.targetGoLive, i.cancelDate);
  if (!free && days !== null) {
    if (days >= FEE_FREE_DAYS_PAST_TARGET)
      return {
        feeFree: true,
        owedCents: 0,
        reason: 'late_go_live',
        daysPastTarget: days
      };
    free = 'within_window';
  }
  const reason = free as Exclude<CancelResult, { feeFree: true }>['reason'];
  if (!i.termStart || i.termMonths === null || i.monthlyCents === null)
    return {
      feeFree: false,
      owedCents: null,
      reason: 'no_term',
      daysPastTarget: days,
      monthsOwed: null
    };
  const m = monthsOwed(i.termStart, i.termMonths, i.cancelDate);
  return {
    feeFree: false,
    owedCents: m * i.monthlyCents,
    reason,
    daysPastTarget: days,
    monthsOwed: m
  };
}
