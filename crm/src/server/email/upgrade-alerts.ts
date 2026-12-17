import { sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { withSystem } from '../tenancy';
import type { BudgetLimits, UpgradeReason } from './budget';
import { platformUsageView } from './platform-usage';

// SPEC-6-02 section 3 "Upgrade trigger": an admin alert `email.upgrade_recommended`, never an action.
// Each reason raises at most one alert per UTC day (the staff notice's dedupe key). Nothing here buys
// a plan, changes a limit or touches the provider: after an upgrade Abdullah sets the limit env values.

export const UPGRADE_ALERT_NAME = 'email.upgrade_recommended';

const REASON_TEXT: Record<UpgradeReason, string> = {
  daily_use_high: 'Email use reached 80% of the daily limit on 3 of the last 7 days.',
  monthly_use_high: 'Email use this month reached 80% of the monthly limit.',
  broadcast_finishes_late: 'A scheduled broadcast would finish more than 3 days after it starts.',
  domain_limit_reached: 'A client asked for a sending domain past the plan limit.',
  system_reserve_used: 'Marketing email used up the reserve kept for sign-in and system email.'
};

export type UpgradeAlert = { reason: UpgradeReason; key: string; title: string; body: string };

/** The dedupe key: one alert per reason per UTC day. */
export function upgradeAlertKey(reason: UpgradeReason, now: Date): string {
  return `${UPGRADE_ALERT_NAME}:${reason}:${now.toISOString().slice(0, 10)}`;
}

/** The alert for one reason: the reason, the current limits and where the paid plans are listed. */
export function upgradeAlert(reason: UpgradeReason, now: Date, l: BudgetLimits): UpgradeAlert {
  return {
    reason,
    key: upgradeAlertKey(reason, now),
    title: 'Email plan: an upgrade is recommended',
    body: [
      REASON_TEXT[reason],
      `The current plan allows ${l.daily} emails a day and ${l.monthly} a month, ${l.systemReserve} a day kept for system email.`,
      'The paid Resend plans and their limits are listed at resend.com/pricing. Nothing was bought or changed.',
      'After an upgrade, set EMAIL_PLATFORM_DAILY_LIMIT and EMAIL_PLATFORM_MONTHLY_LIMIT to the new limits.'
    ].join(' ')
  };
}

/** Stores one staff alert. Returns false when this key was already raised (the database dedupes). */
export type AlertRecorder = (a: UpgradeAlert) => Promise<boolean>;

export function staffAlertRecorder(db?: Db): AlertRecorder {
  return async (a) => {
    const rows = (await withSystem(
      (tx) =>
        tx.execute(
          sql`select record_staff_notification('ops_alert', ${a.title}, ${a.body}, '/admin/operations', ${a.key}) as id`
        ),
      { db: db ?? getWorkerDb() }
    )) as unknown as { id: string | null }[];
    return Boolean(rows[0]?.id);
  };
}

/** Raises one alert per reason not yet raised today. Returns the reasons that raised a new alert. */
export async function raiseUpgradeAlerts(
  reasons: readonly UpgradeReason[],
  opts: { now?: Date; limits?: BudgetLimits; record?: AlertRecorder; db?: Db } = {}
): Promise<UpgradeReason[]> {
  const now = opts.now ?? new Date();
  const limits = opts.limits ?? limitsFromEnv();
  const record = opts.record ?? staffAlertRecorder(opts.db);
  const raised: UpgradeReason[] = [];
  for (const reason of new Set(reasons)) {
    if (await record(upgradeAlert(reason, now, limits))) raised.push(reason);
  }
  return raised;
}

export function limitsFromEnv(): BudgetLimits {
  const e = getEnv();
  return {
    daily: e.EMAIL_PLATFORM_DAILY_LIMIT,
    monthly: e.EMAIL_PLATFORM_MONTHLY_LIMIT,
    systemReserve: e.EMAIL_SYSTEM_RESERVE_DAILY
  };
}

/** The daily check: the usage-based reasons from the platform counts. Broadcast and domain reasons are raised where they happen. */
export async function runEmailUpgradeCheck(
  opts: { db?: Db; now?: Date; limits?: BudgetLimits; record?: AlertRecorder } = {}
): Promise<UpgradeReason[]> {
  const now = opts.now ?? new Date();
  const limits = opts.limits ?? limitsFromEnv();
  const view = await platformUsageView({ db: opts.db, now, limits });
  return raiseUpgradeAlerts(view.upgradeReasons, { ...opts, now, limits });
}
