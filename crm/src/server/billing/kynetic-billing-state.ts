import { ValidationError } from '../errors';

const invalid = (message: string) => new ValidationError({ _: [message] });

// SPEC-3-02. Pure rules for Kynetic's own billing: state machine and plan checks. No default amounts.
export const SUBSCRIPTION_STATES = [
  'pending',
  'active',
  'past_due',
  'grace',
  'suspension_proposed',
  'suspended',
  'canceled'
] as const;
export type SubscriptionState = (typeof SUBSCRIPTION_STATES)[number];

const ALLOWED: Record<SubscriptionState, SubscriptionState[]> = {
  pending: ['active', 'canceled'],
  active: ['past_due', 'canceled'],
  past_due: ['active', 'grace', 'canceled'],
  grace: ['active', 'suspension_proposed', 'canceled'],
  suspension_proposed: ['active', 'grace', 'suspended', 'canceled'],
  suspended: ['active', 'canceled'],
  canceled: []
};

export function canTransition(from: SubscriptionState, to: SubscriptionState): boolean {
  return ALLOWED[from].includes(to);
}

/**
 * The daily job may move a subscription forward on its own, but only as far as `suspension_proposed`.
 * `suspended` needs an admin's approved billing_actions row, so it is never reachable from the job.
 */
export function nextAutomaticState(
  state: SubscriptionState,
  input: { pastDueSince: Date | null; graceDays: number; now: Date }
): SubscriptionState {
  if (state === 'past_due') return 'grace';
  if (state === 'grace' && input.pastDueSince) {
    const elapsedDays = (input.now.getTime() - input.pastDueSince.getTime()) / 86_400_000;
    if (elapsedDays >= input.graceDays) return 'suspension_proposed';
  }
  return state;
}

export type ScheduleItem = {
  label: string;
  amountMinor: number;
  trigger: 'on_start' | 'on_go_live' | 'date';
  dueOn?: string;
};

export function assertValidPlan(plan: {
  setupMinor: number;
  monthlyMinor: number;
  graceDays: number;
  setupSchedule: ScheduleItem[];
}): void {
  for (const [k, v] of Object.entries({
    setupMinor: plan.setupMinor,
    monthlyMinor: plan.monthlyMinor,
    graceDays: plan.graceDays
  })) {
    if (!Number.isSafeInteger(v) || v < 0) throw invalid(`${k} must be a whole number, 0 or more`);
  }
  for (const i of plan.setupSchedule) {
    if (!Number.isSafeInteger(i.amountMinor) || i.amountMinor < 0)
      throw invalid('Schedule amounts are whole minor units');
    if (i.trigger === 'date' && !i.dueOn) throw invalid('A date trigger needs dueOn');
  }
  const sum = plan.setupSchedule.reduce((a, i) => a + i.amountMinor, 0);
  if (sum !== plan.setupMinor)
    throw invalid(`Schedule adds up to ${sum}, but the setup amount is ${plan.setupMinor}`);
}

/** The start dialog repeats typed amounts; they must equal the stored plan exactly. */
export function assertConfirmedAmounts(
  plan: { setupMinor: number; monthlyMinor: number },
  confirm: { setupMinor: number; monthlyMinor: number }
): void {
  if (plan.setupMinor !== confirm.setupMinor || plan.monthlyMinor !== confirm.monthlyMinor) {
    throw invalid('Confirmed amounts do not match the plan');
  }
}

/** Test mode only: refuses any live key or live-mode flag. */
export function assertTestModeOnly(input: {
  keys: (string | undefined)[];
  livemode?: boolean;
}): void {
  if (input.livemode) throw invalid('Live mode is not allowed');
  for (const k of input.keys) {
    if (k && /^(sk|rk)_live_/.test(k)) throw invalid('A live Stripe key is configured; refusing');
  }
}
