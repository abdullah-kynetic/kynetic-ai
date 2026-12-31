import { createHash } from 'node:crypto';
import { checkWindow, isValidTimeZone, type QuietWindow } from '../consent/quiet-hours';

/**
 * MESSAGE RULES. One place for the proven message rules from the free-tools research (kynetic-brain,
 * Research/kynetic-free-tools-research.md, sections 1, 2, 4, 6 and 12). Pure data and pure functions:
 * nothing here sends, reads the database or calls a provider. Every send still goes through the
 * outbound gate (PROVIDER_MODE=stub and OUTBOUND_ENABLED=false stay set).
 *
 * All wording below is DRAFT wording for Abdullah to approve. Editing a live template still goes
 * through the versioned approval flow in editing.ts. See docs/message-rules/README.md.
 *
 * Merge fields: `{{firstName}}`, `{{businessName}}` and `{{serviceName}}` in recipe and step wording;
 * `{business}` in the missed-call text; `{first_name}` and `{business}` in the referral text.
 */

// ---------------------------------------------------------------------------------------------
// 1. Speed to Lead, with Missed Call Text Back
// ---------------------------------------------------------------------------------------------

/** The first text after a missed call waits about 5 seconds and never more than 30. */
export const MISSED_CALL_DELAY_SECONDS = {
  min: 5,
  default: 5,
  max: 30
} as const;

export function clampMissedCallDelaySeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) return MISSED_CALL_DELAY_SECONDS.default;
  return Math.min(
    MISSED_CALL_DELAY_SECONDS.max,
    Math.max(MISSED_CALL_DELAY_SECONDS.min, Math.round(seconds))
  );
}

export const PHONE_LINE_TYPES = ['mobile', 'voip', 'landline', 'unknown'] as const;
export type PhoneLineType = (typeof PHONE_LINE_TYPES)[number];

export type TextEligibility =
  | { eligible: true }
  | {
      eligible: false;
      /** Recorded on the missed-call row as the skip reason. */
      reason: 'landline' | 'line_type_unknown' | 'unwanted_caller';
      /** True when a person must look at it (an unknown line type is never guessed). */
      flagForPerson: boolean;
    };

/**
 * Filters before any text is planned. Uses the STORED line type: nothing is looked up here. A mobile
 * or VoIP line may get a text. A landline never does. A missing or unknown type means no text and a
 * flag for a person. A caller already marked do-not-contact is an unwanted caller.
 */
export function textEligibility(input: {
  lineType: string | null | undefined;
  doNotCallAt?: string | null;
}): TextEligibility {
  if (input.doNotCallAt)
    return { eligible: false, reason: 'unwanted_caller', flagForPerson: false };
  if (input.lineType === 'mobile' || input.lineType === 'voip') return { eligible: true };
  if (input.lineType === 'landline')
    return { eligible: false, reason: 'landline', flagForPerson: false };
  return { eligible: false, reason: 'line_type_unknown', flagForPerson: true };
}

/** Setup checklist item shown when a client turns on Speed to Lead with Missed Call Text Back. */
export const MISSED_CALL_SETUP_CHECKLIST = [
  {
    key: 'forward_main_line',
    label:
      "Forward the client's main business line to the tracking number. The missed-call text only starts for calls that reach the tracking number."
  }
] as const;

/** The caller's choice at the start: keep going by text, leave a message, or talk to the team. */
export const CALLER_CHOICES = ['text', 'voicemail', 'team'] as const;
export type CallerChoice = (typeof CALLER_CHOICES)[number];

const CHOICE_WORDS: Record<CallerChoice, readonly string[]> = {
  text: ['text', '1'],
  voicemail: ['message', 'voicemail', '2'],
  team: ['call', 'team', '3']
};

/** Reads one reply as a choice. Returns null for anything else, so free text is never guessed. */
export function parseCallerChoice(reply: string): CallerChoice | null {
  const word = reply
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, '')
    .split(/\s+/)[0];
  if (!word) return null;
  for (const choice of CALLER_CHOICES) if (CHOICE_WORDS[choice].includes(word)) return choice;
  return null;
}

/** DRAFT. The missed-call text itself. Names the business, offers the three choices, has opt-out wording. */
export const MISSED_CALL_DRAFT_BODY =
  'Sorry we missed your call to {business}. How would you like to go from here? Reply TEXT to keep going by text, MESSAGE to leave us a message, or CALL to have our team call you. Reply STOP to opt out.';

/** DRAFT. First text for a new lead who asked for contact (recipe default for Speed to Lead). */
export const SPEED_TO_LEAD_DRAFT_TEMPLATE =
  'Hi {{firstName}}, this is {{businessName}}. Thanks for reaching out about {{serviceName}}. When is a good time to talk? Reply STOP to opt out.';

/** Timed follow-ups run only while the lead has not replied. Delays are minutes after the last text. */
export const SPEED_TO_LEAD_FOLLOWUP_DELAYS_MINUTES = [60, 24 * 60, 3 * 24 * 60] as const;

/**
 * Every reason a run for a contact stops. `reply`, `booked` and `won_lost` are written by
 * stopContactRuns; the rest cancel the run (cancelContactRuns). Opt-out arrives as `consent.revoked`
 * (a STOP reply) and as `email.unsubscribed`.
 */
export const STOP_REASONS = [
  'reply',
  'booked',
  'won_lost',
  'consent_revoked',
  'unsubscribed',
  'human_takeover'
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** True when a person has taken over the conversation: automation must not send to this contact. */
export function takeoverStopsAutomation(contact: { aiPausedAt?: string | null }): boolean {
  return Boolean(contact.aiPausedAt);
}

/**
 * Short in-app summary for the owner after a missed-call conversation. No phone number, no email, no
 * text out: it is stored on the missed-call row and shown in the portal.
 */
export function buildOwnerSummary(input: {
  businessName: string;
  firstName?: string | null;
  choice: CallerChoice | null;
  textsSent: number;
  callerReplied: boolean;
  needsPerson: boolean;
}): string {
  const who = input.firstName?.trim() ? input.firstName.trim() : 'A caller';
  const choice =
    input.choice === 'text'
      ? 'chose to keep going by text'
      : input.choice === 'voicemail'
        ? 'chose to leave a message'
        : input.choice === 'team'
          ? 'asked to talk to the team'
          : 'has not chosen yet';
  const parts = [
    `${who} missed ${input.businessName} and ${choice}.`,
    input.textsSent === 0
      ? 'No text has gone out.'
      : `${input.textsSent} text${input.textsSent === 1 ? '' : 's'} sent.`,
    input.callerReplied ? 'They replied.' : 'No reply yet.',
    input.needsPerson ? 'A person needs to look at this one.' : ''
  ].filter(Boolean);
  return parts.join(' ').slice(0, 600);
}

// ---------------------------------------------------------------------------------------------
// Quiet hours, applied to every planned step
// ---------------------------------------------------------------------------------------------

export type PlannedTime = { at: Date; holdReason: 'quiet_hours' | null };

/**
 * A step due outside the contact window (08:00 to 21:00 lead-local) moves to the next open time. The
 * 5 to 30 second missed-call text follows the same rule: it is held until the window opens, and the
 * hold reason is recorded. An unknown time zone returns the due time unchanged: the outbound gate
 * still refuses it at send time (`unknown_timezone`).
 */
export function planSendTime(
  due: Date,
  timeZone: string | null | undefined,
  window?: QuietWindow
): PlannedTime {
  if (!isValidTimeZone(timeZone)) return { at: due, holdReason: null };
  const check = checkWindow(due, timeZone, window);
  return check.open
    ? { at: due, holdReason: null }
    : { at: check.nextOpen, holdReason: 'quiet_hours' };
}

// ---------------------------------------------------------------------------------------------
// 2. Quote follow-up and estimate visit reminders (remodeler defaults)
// ---------------------------------------------------------------------------------------------

/** At most four follow-ups. The shop (AA Auto Body) steps in quote-followup-steps.ts are separate and unchanged. */
export const QUOTE_FOLLOWUP_MAX = 4;

export type RuleStep = { channel: 'sms'; delayMinutes: number; body: string };

/**
 * DRAFT remodeler quote follow-up. Friendly first, more direct each step. Delays are minutes from the
 * moment the quote is sent (the same clock the shop steps use). The first step carries opt-out wording.
 */
export const REMODELER_QUOTE_FOLLOWUP_STEPS: readonly RuleStep[] = [
  {
    channel: 'sms',
    delayMinutes: 2 * 24 * 60,
    body: 'Hi {{firstName}}, this is {{businessName}}. Just checking that your estimate came through. Happy to answer any questions. Reply STOP to opt out.'
  },
  {
    channel: 'sms',
    delayMinutes: 5 * 24 * 60,
    body: 'Hi {{firstName}}, {{businessName}} here. Is there anything in the estimate you would like us to explain or adjust?'
  },
  {
    channel: 'sms',
    delayMinutes: 9 * 24 * 60,
    body: 'Hi {{firstName}}, your estimate from {{businessName}} is still open. Are you planning to move ahead, or should we close it out?'
  },
  {
    channel: 'sms',
    delayMinutes: 14 * 24 * 60,
    body: '{{firstName}}, this is our last note about your estimate from {{businessName}}. Reply YES to schedule the work, or tell us if your plans changed.'
  }
];

/** Estimate visit reminders: 24 hours and 2 hours before the visit (minutes before). */
export const ESTIMATE_REMINDER_OFFSETS_MINUTES: readonly number[] = [24 * 60, 2 * 60];

/** DRAFT. Estimate visit reminder wording (kept in step with estimate-reminders DEFAULT_ESTIMATE_TEMPLATE). */
export const ESTIMATE_REMINDER_DRAFT_TEMPLATE =
  'Hi {first_name}, a reminder that {business} is coming for your estimate on {when}.{prep} Need to change it? {link}';

// ---------------------------------------------------------------------------------------------
// 3. Review requests
// ---------------------------------------------------------------------------------------------

export const REVIEW_RULES = {
  /** At most this many follow-ups in total per customer, unless the client's settings say otherwise. */
  maxFollowUps: 1,
  /** At most one follow-up per customer per day. */
  minHoursBetweenFollowUps: 24
} as const;

/** Only completed jobs that have not been asked yet. */
export function reviewAskEligible(input: {
  status: string | null | undefined;
  alreadyAsked: boolean;
}): boolean {
  return input.status === 'completed' && !input.alreadyAsked;
}

/** One follow-up per day, and no more than `maxFollowUps` in total. */
export function reviewFollowUpAllowed(input: {
  followUpsSent: number;
  lastFollowUpAt: Date | null;
  now: Date;
  maxFollowUps?: number;
}): boolean {
  const max = input.maxFollowUps ?? REVIEW_RULES.maxFollowUps;
  if (input.followUpsSent >= max) return false;
  if (!input.lastFollowUpAt) return true;
  return (
    input.now.getTime() - input.lastFollowUpAt.getTime() >=
    REVIEW_RULES.minHoursBetweenFollowUps * 3_600_000
  );
}

/** DRAFT. The ask. The sender adds the customer's tracked link; the template never holds a link. */
export const REVIEW_ASK_DRAFT_TEMPLATE =
  'Hi {{firstName}}, thank you for choosing {{businessName}}. If you have a minute, would you share your experience in a Google review? Reply STOP to opt out.';

/** DRAFT. The one follow-up. Same wording for everyone: no star filter, no sentiment check. */
export const REVIEW_FOLLOWUP_DRAFT_TEMPLATE =
  'Hi {{firstName}}, a quick reminder from {{businessName}}. A short Google review helps a small team a lot. Thank you either way.';

/**
 * The same Google review link for every customer, made unique per customer by an opaque tag taken from
 * the request id. The link is added by the sender from the stored link, never typed into a template.
 * Click counting needs a redirect route that is not built yet (open item in the README).
 */
export function trackedReviewLink(storedUrl: string, requestId: string): string {
  const tag = createHash('sha256').update(`review:${requestId}`).digest('hex').slice(0, 12);
  const url = new URL(storedUrl);
  url.searchParams.set('utm_source', 'kynetic');
  url.searchParams.set('utm_content', tag);
  return url.toString();
}

/** Words that would turn a review ask into gating or an incentive. None may appear in review wording. */
export const REVIEW_GATING_WORDS =
  /\b(rate|rating|stars?|score|how (was|did)|satisf\w*|happy with|if you (were|are) (happy|satisfied)|discount|gift|reward|free)\b/i;

// ---------------------------------------------------------------------------------------------
// 4. Referral asks (Bill Cates' VIPS order)
// ---------------------------------------------------------------------------------------------

/** Ask before the job ends, or right at completion. */
export const REFERRAL_TIMING = {
  ask: 'before_job_ends_or_at_completion',
  minDaysSinceJob: 0
} as const;

/**
 * DRAFT. VIPS order: Value delivered, request is Important, ask Permission, then Suggest kinds of
 * people. Asks "is there someone I can reach out to", never "please recommend me". No reward,
 * discount or payment wording.
 */
export const REFERRAL_VIPS_DRAFT_TEMPLATE =
  'Hi {first_name}, it was a pleasure finishing your project with {business}, and we are glad it turned out well. Referrals matter a lot to a company our size. Is it okay if I ask you something? Is there someone I can reach out to, like a neighbor, a friend or family member planning a kitchen, bath or basement project?';

/** Words that must never appear in a referral request. */
export const REFERRAL_BANNED_WORDS =
  /\b(reward|rewards|discount|gift|cash|bonus|credit|prize|payment|\$\d+|free|please recommend)\b/i;

/** A stable per-customer code, for example `KR-4F9A2C7B`. Derived from ids, so it needs no new column. */
export function referralCodeFor(tenantId: string, contactId: string): string {
  const h = createHash('sha256').update(`referral:${tenantId}:${contactId}`).digest('hex');
  return `KR-${h.slice(0, 8).toUpperCase()}`;
}

/** The sentence added after the request so a referred person can name who sent them. */
export function referralCodeLine(code: string): string {
  return `If you pass along our name, mention code ${code} so we know who sent them.`;
}

/** Wording checks used by the tests and the docs: true when the text follows the rules. */
export function referralWordingProblem(text: string): string | null {
  if (REFERRAL_BANNED_WORDS.test(text)) return 'reward_or_payment_wording';
  const v = text.toLowerCase().indexOf('pleasure');
  const i = text.toLowerCase().indexOf('matter');
  const p = text.toLowerCase().indexOf('okay if i ask');
  const s = text.toLowerCase().indexOf('someone i can reach out to');
  if (!(v >= 0 && i > v && p > i && s > p)) return 'not_vips_order';
  return null;
}
