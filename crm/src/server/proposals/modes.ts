import { paymentSchedule, type ScheduleItem } from './lines';

// Playbook alignment (2026-12-25). Pure proposal modes. Both extra modes are DRAFT: nothing here is approved,
// nothing is sent, and no contract wording exists yet (counsel review is open).
export type ProposalMode = 'standard' | 'thirty_day_fix' | 'founder_reactivation_revshare';

export const MODE_LABEL: Record<ProposalMode, string> = {
  standard: 'Standard proposal',
  thirty_day_fix: '30-day fix',
  founder_reactivation_revshare: 'Founder reactivation rev-share (DRAFT)'
};

export const DRAFT_MODE_NOTE = 'Draft terms. Not approved, not sent, and not reviewed by counsel.';

export type ThirtyDayFix = {
  mode: 'thirty_day_fix';
  fixDays: 30;
  schedule: ScheduleItem[];
  /** The fix leads into a Managed AI Team monthly fee. Zero or null means the client stops after the fix. */
  managedAiTeamMonthlyCents: number | null;
  draft: true;
};

/** One problem fixed in 30 days. The fix fee is paid half at signing and half at completion (50/50). */
export function thirtyDayFix(input: {
  fixFeeCents: number;
  managedAiTeamMonthlyCents?: number | null;
}): ThirtyDayFix {
  if (!Number.isInteger(input.fixFeeCents) || input.fixFeeCents < 0)
    throw new Error('Invalid fix fee');
  const monthly = input.managedAiTeamMonthlyCents ?? null;
  if (monthly !== null && (!Number.isInteger(monthly) || monthly < 0))
    throw new Error('Invalid Managed AI Team fee');
  const [first, rest] = paymentSchedule(input.fixFeeCents) as [ScheduleItem, ScheduleItem];
  return {
    mode: 'thirty_day_fix',
    fixDays: 30,
    schedule: [first, { ...rest, label: 'At completion' }],
    managedAiTeamMonthlyCents: monthly,
    draft: true
  };
}

/** DRAFT: 25% of revenue booked from the reactivation, for the first 3 founders only. */
export const DRAFT_FOUNDER_REVSHARE_BPS = 2500;
export const DRAFT_FOUNDER_REVSHARE_SLOTS = 3;

export type FounderRevShare = {
  mode: 'founder_reactivation_revshare';
  revShareBps: number;
  shareCents: number;
  draft: true;
};

/**
 * Rev-share on revenue from reactivated leads. `founderSlot` is the 1-based founder number; only the first
 * three founders qualify. `bookedRevenueCents` is revenue the client confirms came from the reactivation.
 */
export function founderReactivationRevShare(input: {
  founderSlot: number;
  bookedRevenueCents: number;
  revShareBps?: number;
}): FounderRevShare {
  if (
    !Number.isInteger(input.founderSlot) ||
    input.founderSlot < 1 ||
    input.founderSlot > DRAFT_FOUNDER_REVSHARE_SLOTS
  )
    throw new Error('Rev-share is for the first 3 founders only');
  if (!Number.isInteger(input.bookedRevenueCents) || input.bookedRevenueCents < 0)
    throw new Error('Invalid booked revenue');
  const bps = input.revShareBps ?? DRAFT_FOUNDER_REVSHARE_BPS;
  if (!Number.isInteger(bps) || bps < 0 || bps > 10_000) throw new Error('Invalid rev-share');
  return {
    mode: 'founder_reactivation_revshare',
    revShareBps: bps,
    shareCents: Math.floor((input.bookedRevenueCents * bps) / 10_000),
    draft: true
  };
}
