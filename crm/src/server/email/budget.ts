// SPEC-6-02: platform send budget against the Resend Free tier, and the upgrade trigger. Pure functions.
// Defaults: 100 a day, 3,000 a month, 40 a day reserved so system email (sign-in links) always goes out.

export type BudgetLimits = { daily: number; monthly: number; systemReserve: number };
export const FREE_TIER: BudgetLimits = { daily: 100, monthly: 3000, systemReserve: 40 };

export type BudgetUse = {
  /** Sent today (UTC), system plus marketing. */
  todayTotal: number;
  /** Sent this calendar month (UTC), system plus marketing. */
  monthTotal: number;
};

/** How many more marketing emails may go out today. Marketing never takes the last `systemReserve`. */
export function marketingRemaining(use: BudgetUse, l: BudgetLimits = FREE_TIER): number {
  const byDay = l.daily - l.systemReserve - use.todayTotal;
  const byMonth = l.monthly - use.monthTotal;
  return Math.max(0, Math.min(byDay, byMonth));
}

/** System email is never blocked by marketing use: only the hard daily and monthly limits stop it. */
export function systemRemaining(use: BudgetUse, l: BudgetLimits = FREE_TIER): number {
  return Math.max(0, Math.min(l.daily - use.todayTotal, l.monthly - use.monthTotal));
}

/** The smallest of the tenant cap, the warm-up cap and what the platform has left. */
export function effectiveCap(
  tenantCap: number,
  warmupCap: number,
  platformRemaining: number
): number {
  return Math.max(0, Math.min(tenantCap, warmupCap, platformRemaining));
}

/** Warm-up schedule by domain age in days (proposed numbers, OPEN Q-8). Day 1 is the first day. */
export function warmupCap(domainAgeDays: number, tenantDailyCap = 500): number {
  const cap =
    domainAgeDays <= 3
      ? 50
      : domainAgeDays <= 7
        ? 150
        : domainAgeDays <= 14
          ? 500
          : domainAgeDays <= 30
            ? 1500
            : Infinity;
  return Math.min(cap, tenantDailyCap);
}

export type UpgradeReason =
  | 'daily_use_high'
  | 'monthly_use_high'
  | 'broadcast_finishes_late'
  | 'domain_limit_reached'
  | 'system_reserve_used';

export type UpgradeInput = {
  /** Total sent on each of the last 7 UTC days (any order). */
  last7DaysTotals: number[];
  monthTotal: number;
  /** Days of marketing sent into the system reserve on any day this week. */
  reserveUsedDays: number;
  /** Days between a scheduled broadcast's start and its projected finish, for each scheduled broadcast. */
  scheduledFinishDelays: number[];
  domainRequestedOverLimit: boolean;
};

/** The reasons an `email.upgrade_recommended` alert is due. An alert only; nothing is bought. */
export function upgradeReasons(i: UpgradeInput, l: BudgetLimits = FREE_TIER): UpgradeReason[] {
  const out: UpgradeReason[] = [];
  if (i.last7DaysTotals.filter((n) => n >= l.daily * 0.8).length >= 3) out.push('daily_use_high');
  if (i.monthTotal >= l.monthly * 0.8) out.push('monthly_use_high');
  if (i.scheduledFinishDelays.some((d) => d > 3)) out.push('broadcast_finishes_late');
  if (i.domainRequestedOverLimit) out.push('domain_limit_reached');
  if (i.reserveUsedDays > 0) out.push('system_reserve_used');
  return out;
}

/**
 * How many a broadcast can send in one day at most: the hourly throttle over 24 hours, the warm-up
 * cap for the domain's age (which includes the tenant cap), and the platform's marketing share.
 */
export function broadcastDailyCapacity(
  i: { throttlePerHour: number; domainAgeDays: number; tenantDailyCap: number },
  l: BudgetLimits = FREE_TIER
): number {
  return Math.max(
    0,
    Math.min(
      i.throttlePerHour * 24,
      warmupCap(i.domainAgeDays, i.tenantDailyCap),
      l.daily - l.systemReserve
    )
  );
}

/**
 * Whole days after its start day that a broadcast of `count` recipients finishes at `perDay`.
 * 0 means it finishes on the day it starts. Infinity when nothing can go out a day.
 */
export function finishDelayDays(count: number, perDay: number): number {
  if (count <= 0) return 0;
  if (perDay <= 0) return Infinity;
  return Math.ceil(count / perDay) - 1;
}
