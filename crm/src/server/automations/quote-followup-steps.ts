import type { AutomationStepInput } from './editing';

/**
 * Quote follow-up for a shop estimate. Times are measured from the moment the job enters Quoted:
 * 1 hour, then day 1, day 3, day 7, and day 14. The first step's delay is the wait before the first
 * text. Later delays are the same clock, not a gap added on top of the previous text.
 */
export const SHOP_QUOTE_FOLLOWUP_STEPS: readonly AutomationStepInput[] = [
  {
    channel: 'sms',
    delayMinutes: 60,
    body: 'Hi, this is a follow-up on the estimate we sent. Happy to answer any questions. Reply STOP to opt out.'
  },
  {
    channel: 'sms',
    delayMinutes: 24 * 60,
    body: 'Checking in a day after your estimate. We can go over it whenever you are ready.'
  },
  {
    channel: 'sms',
    delayMinutes: 3 * 24 * 60,
    body: 'Your estimate is still open. Tell us if you want to move ahead with the repair.'
  },
  {
    channel: 'sms',
    delayMinutes: 7 * 24 * 60,
    body: 'It has been a week since your estimate. The shop can still do the work if you want it.'
  },
  {
    channel: 'sms',
    delayMinutes: 14 * 24 * 60,
    body: 'This is our last note about your estimate. Call the shop if you still want the car repaired.'
  }
];

/** When a quote-follow-up step is due, counted from enrollment. */
export function quoteFollowUpWhen(enrolledAt: Date, delayMinutes: number): Date {
  return new Date(enrolledAt.getTime() + delayMinutes * 60_000);
}
