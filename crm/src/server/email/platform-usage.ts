import { and, gte, lt, sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import { emailPlatformUsage } from '../db/schema';
import {
  FREE_TIER,
  marketingRemaining,
  systemRemaining,
  upgradeReasons,
  type BudgetLimits,
  type UpgradeReason
} from './budget';
import type { EmailStream } from './suppression-rules';

// SPEC-6-02 / 6-06: platform-wide counts per UTC day, and the admin budget view.

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const monthStart = (d: Date) => `${d.toISOString().slice(0, 7)}-01`;
const nextMonthStart = (d: Date) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);

export async function recordPlatformSend(
  stream: EmailStream,
  count = 1,
  opts: { db?: Db; now?: Date } = {}
): Promise<void> {
  const db = opts.db ?? getWorkerDb();
  const day = dayOf(opts.now ?? new Date());
  await db
    .insert(emailPlatformUsage)
    .values({
      day,
      systemSent: stream === 'system' ? count : 0,
      marketingSent: stream === 'marketing' ? count : 0
    })
    .onConflictDoUpdate({
      target: emailPlatformUsage.day,
      set:
        stream === 'system'
          ? { systemSent: sql`${emailPlatformUsage.systemSent} + ${count}` }
          : { marketingSent: sql`${emailPlatformUsage.marketingSent} + ${count}` }
    });
}

export type PlatformUsageView = {
  today: { system: number; marketing: number; total: number; limit: number };
  month: { total: number; limit: number };
  marketingRemainingToday: number;
  systemRemainingToday: number;
  upgradeReasons: UpgradeReason[];
};

/** What the admin Health screen shows: use against both limits and why an upgrade alert is open. */
export async function platformUsageView(
  opts: {
    db?: Db;
    now?: Date;
    limits?: BudgetLimits;
    domainRequestedOverLimit?: boolean;
    scheduledFinishDelays?: number[];
  } = {}
): Promise<PlatformUsageView> {
  const db = opts.db ?? getWorkerDb();
  const now = opts.now ?? new Date();
  const l = opts.limits ?? FREE_TIER;
  const month = await db
    .select()
    .from(emailPlatformUsage)
    .where(
      and(
        gte(emailPlatformUsage.day, monthStart(now)),
        lt(emailPlatformUsage.day, nextMonthStart(now))
      )
    );
  const weekStart = dayOf(new Date(now.getTime() - 6 * 86_400_000));
  const total = (r: { systemSent: number; marketingSent: number }) =>
    r.systemSent + r.marketingSent;
  const today = month.find((r) => r.day === dayOf(now));
  const todayTotal = today ? total(today) : 0;
  const monthTotal = month.reduce((n, r) => n + total(r), 0);
  const last7 = await db
    .select()
    .from(emailPlatformUsage)
    .where(gte(emailPlatformUsage.day, weekStart));
  // marketing alone went past the line it must stay under (daily limit minus the system reserve)
  const reserveUsedDays = last7.filter((r) => r.marketingSent > l.daily - l.systemReserve).length;
  const use = { todayTotal, monthTotal };
  return {
    today: {
      system: today?.systemSent ?? 0,
      marketing: today?.marketingSent ?? 0,
      total: todayTotal,
      limit: l.daily
    },
    month: { total: monthTotal, limit: l.monthly },
    marketingRemainingToday: marketingRemaining(use, l),
    systemRemainingToday: systemRemaining(use, l),
    upgradeReasons: upgradeReasons(
      {
        last7DaysTotals: last7.map(total),
        monthTotal,
        reserveUsedDays,
        scheduledFinishDelays: opts.scheduledFinishDelays ?? [],
        domainRequestedOverLimit: opts.domainRequestedOverLimit ?? false
      },
      l
    )
  };
}
