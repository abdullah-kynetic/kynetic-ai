import { describe, expect, it } from 'vitest';
import {
  CALLER_CHOICES,
  ESTIMATE_REMINDER_DRAFT_TEMPLATE,
  ESTIMATE_REMINDER_OFFSETS_MINUTES,
  MISSED_CALL_DELAY_SECONDS,
  MISSED_CALL_DRAFT_BODY,
  MISSED_CALL_SETUP_CHECKLIST,
  QUOTE_FOLLOWUP_MAX,
  REFERRAL_VIPS_DRAFT_TEMPLATE,
  REMODELER_QUOTE_FOLLOWUP_STEPS,
  REVIEW_ASK_DRAFT_TEMPLATE,
  REVIEW_FOLLOWUP_DRAFT_TEMPLATE,
  REVIEW_GATING_WORDS,
  SPEED_TO_LEAD_DRAFT_TEMPLATE,
  STOP_REASONS,
  buildOwnerSummary,
  clampMissedCallDelaySeconds,
  parseCallerChoice,
  planSendTime,
  referralCodeFor,
  referralWordingProblem,
  reviewAskEligible,
  reviewFollowUpAllowed,
  takeoverStopsAutomation,
  textEligibility,
  trackedReviewLink
} from '@/server/automations/message-rules';
import { checkSequence, MAX_STEPS } from '@/server/automations/editing';
import {
  RECIPES,
  defaultsFor,
  templateProblem,
  writeSchema
} from '@/server/automations/recipe-registry';
import {
  CANCEL_EVENTS,
  quoteFollowUpCapReached,
  renderStepBody
} from '@/server/automations/worker';
import { SHOP_QUOTE_FOLLOWUP_STEPS } from '@/server/automations/quote-followup-steps';
import { buildChecklist } from '@/server/admin/onboarding-steps';
import { validateMissedCallBody } from '@/server/missed-call/template';
import { referralMessage, DEFAULT_TEMPLATE } from '@/server/referral-requests/message';
import { reviewMessage } from '@/server/reviews';
import { planReminderTimes } from '@/server/appointments/reminders';
import { DEFAULT_ESTIMATE_OFFSETS_MINUTES } from '@/server/estimate-reminders';

describe('Speed to Lead with Missed Call Text Back', () => {
  it('the first text waits 5 to 30 seconds, default 5, and the recipe agrees', () => {
    expect(MISSED_CALL_DELAY_SECONDS).toEqual({ min: 5, default: 5, max: 30 });
    expect(clampMissedCallDelaySeconds(0)).toBe(5);
    expect(clampMissedCallDelaySeconds(60)).toBe(30);
    expect(clampMissedCallDelaySeconds(12)).toBe(12);
    expect(clampMissedCallDelaySeconds(Number.NaN)).toBe(5);
    const d = defaultsFor('missed_call_textback') as { delaySeconds: number };
    expect(d.delaySeconds).toBe(5);
    const w = writeSchema('missed_call_textback');
    expect(w.safeParse({ delaySeconds: 4 }).success).toBe(false);
    expect(w.safeParse({ delaySeconds: 31 }).success).toBe(false);
    expect(w.safeParse({ delaySeconds: 30 }).success).toBe(true);
    // the recipe key and the speed to lead recipe are unchanged
    expect(Object.keys(RECIPES)).toContain('missed_call_textback');
    expect(Object.keys(RECIPES)).toContain('speed_to_lead');
  });

  it('mobile and VoIP lines may be texted; landline, unknown and missing lines may not', () => {
    expect(textEligibility({ lineType: 'mobile' })).toEqual({ eligible: true });
    expect(textEligibility({ lineType: 'voip' })).toEqual({ eligible: true });
    expect(textEligibility({ lineType: 'landline' })).toMatchObject({
      eligible: false,
      reason: 'landline',
      flagForPerson: false
    });
    for (const t of ['unknown', null, undefined, 'garbage'])
      expect(textEligibility({ lineType: t })).toMatchObject({
        eligible: false,
        reason: 'line_type_unknown',
        flagForPerson: true
      });
    expect(
      textEligibility({
        lineType: 'mobile',
        doNotCallAt: '2026-10-01T00:00:00Z'
      })
    ).toMatchObject({ eligible: false, reason: 'unwanted_caller' });
  });

  it('the setup checklist says the main line forwards to the tracking number', () => {
    expect(MISSED_CALL_SETUP_CHECKLIST[0].label).toMatch(/forward/i);
    expect(MISSED_CALL_SETUP_CHECKLIST[0].label).toMatch(/tracking number/i);
  });

  it('turning on missed-call text-back adds the forward-the-main-line step to a new client checklist', () => {
    const steps = buildChecklist(['platform', 'missed_call_textback']);
    expect(
      steps.some((s) => s.stepKey === 'forward_main_line' && /tracking number/.test(s.title))
    ).toBe(true);
    expect(buildChecklist(['platform']).some((s) => s.stepKey === 'forward_main_line')).toBe(false);
  });

  it('the caller has three choices and only clear replies are read', () => {
    expect([...CALLER_CHOICES]).toEqual(['text', 'voicemail', 'team']);
    expect(parseCallerChoice('TEXT')).toBe('text');
    expect(parseCallerChoice(' 2 ')).toBe('voicemail');
    expect(parseCallerChoice('Message please')).toBe('voicemail');
    expect(parseCallerChoice('call!')).toBe('team');
    expect(parseCallerChoice('I need a new roof')).toBeNull();
    expect(parseCallerChoice('')).toBeNull();
  });

  it('every stop reason is covered: reply, booked, won, lost, opt-out and takeover', () => {
    expect([...STOP_REASONS]).toEqual(
      expect.arrayContaining(['reply', 'booked', 'won_lost', 'consent_revoked', 'human_takeover'])
    );
    const cancelled = CANCEL_EVENTS.map(([e]) => e as string);
    expect(cancelled).toContain('consent.revoked'); // a STOP reply
    expect(cancelled).toContain('email.unsubscribed');
  });

  it('human takeover is on whenever the contact is paused', () => {
    expect(takeoverStopsAutomation({ aiPausedAt: '2026-10-26T00:00:00Z' })).toBe(true);
    expect(takeoverStopsAutomation({ aiPausedAt: null })).toBe(false);
    expect(takeoverStopsAutomation({})).toBe(false);
  });

  it('the draft text names the business, offers the three choices, has opt-out wording and no link', () => {
    expect(validateMissedCallBody(MISSED_CALL_DRAFT_BODY)).toMatchObject({
      ok: true
    });
    expect(MISSED_CALL_DRAFT_BODY).toMatch(/\{business\}/);
    expect(MISSED_CALL_DRAFT_BODY).toMatch(/TEXT.*MESSAGE.*CALL/);
    expect(MISSED_CALL_DRAFT_BODY).toMatch(/STOP/);
    expect(templateProblem(SPEED_TO_LEAD_DRAFT_TEMPLATE)).toBeNull();
    expect(SPEED_TO_LEAD_DRAFT_TEMPLATE).toMatch(/STOP/);
  });

  it('the owner summary is short, in-app only, and carries no phone number', () => {
    const s = buildOwnerSummary({
      businessName: 'Sample Remodeling Co.',
      firstName: 'Ana',
      choice: 'team',
      textsSent: 1,
      callerReplied: true,
      needsPerson: true
    });
    expect(s).toContain('Ana');
    expect(s).toContain('talk to the team');
    expect(s).toContain('A person needs to look at this one.');
    expect(s.length).toBeLessThanOrEqual(600);
    expect(s).not.toMatch(/\d{7,}/);
    expect(
      buildOwnerSummary({
        businessName: 'X',
        choice: null,
        textsSent: 0,
        callerReplied: false,
        needsPerson: false
      })
    ).toContain('No text has gone out.');
  });
});

describe('quiet hours', () => {
  it('a step due at 22:00 lead-local moves to 08:00 the next morning and says why', () => {
    const due = new Date('2026-10-27T05:00:00Z'); // 22:00 PDT
    expect(planSendTime(due, 'America/Los_Angeles')).toEqual({
      at: new Date('2026-10-27T15:00:00Z'),
      holdReason: 'quiet_hours'
    });
  });
  it('a step due at 03:00 lead-local moves to 08:00 the same morning', () => {
    const due = new Date('2026-10-27T10:00:00Z'); // 03:00 PDT
    expect(planSendTime(due, 'America/Los_Angeles').at).toEqual(new Date('2026-10-27T15:00:00Z'));
  });
  it('a step inside the window is untouched, and an unknown zone is left to the gate', () => {
    const due = new Date('2026-10-26T18:00:00Z');
    expect(planSendTime(due, 'America/Los_Angeles')).toEqual({
      at: due,
      holdReason: null
    });
    expect(planSendTime(due, null)).toEqual({ at: due, holdReason: null });
  });
  it('the 5 second missed-call text follows the same hold rule', () => {
    const call = new Date('2026-10-27T05:00:00Z');
    const due = new Date(call.getTime() + MISSED_CALL_DELAY_SECONDS.default * 1000);
    expect(planSendTime(due, 'America/Chicago').holdReason).toBe('quiet_hours');
  });
});

describe('quote follow-up and estimate reminders', () => {
  it('has at most four follow-ups, friendly first and more direct each step', () => {
    expect(QUOTE_FOLLOWUP_MAX).toBe(4);
    expect(REMODELER_QUOTE_FOLLOWUP_STEPS).toHaveLength(4);
    expect(REMODELER_QUOTE_FOLLOWUP_STEPS.length).toBeLessThanOrEqual(MAX_STEPS);
    expect(REMODELER_QUOTE_FOLLOWUP_STEPS[0]!.body).toMatch(/happy to answer/i);
    expect(REMODELER_QUOTE_FOLLOWUP_STEPS[3]!.body).toMatch(/last note/i);
    const delays = REMODELER_QUOTE_FOLLOWUP_STEPS.map((s) => s.delayMinutes);
    expect(delays).toEqual([...delays].toSorted((a, b) => a - b));
  });
  it('the drafts pass the same compliance check a live edit must pass', () => {
    expect(checkSequence(REMODELER_QUOTE_FOLLOWUP_STEPS)).toEqual({});
    for (const s of REMODELER_QUOTE_FOLLOWUP_STEPS) expect(s.body.length).toBeLessThanOrEqual(320);
  });
  it('the recipe caps attempts at four and the worker stops after four', () => {
    expect((defaultsFor('quote_followup') as { maxAttempts: number }).maxAttempts).toBe(4);
    expect(writeSchema('quote_followup').safeParse({ maxAttempts: 5 }).success).toBe(false);
    expect(quoteFollowUpCapReached(4, 3)).toBe(false);
    expect(quoteFollowUpCapReached(4, 4)).toBe(true);
    expect(quoteFollowUpCapReached(9, 4)).toBe(true);
    expect(quoteFollowUpCapReached(undefined, 10)).toBe(false); // the shop steps have no cap of their own
  });
  it('leaves the shop wording and timing exactly as they were', () => {
    expect(SHOP_QUOTE_FOLLOWUP_STEPS).toHaveLength(5);
    expect(SHOP_QUOTE_FOLLOWUP_STEPS[0]!.body).toBe(
      'Hi, this is a follow-up on the estimate we sent. Happy to answer any questions. Reply STOP to opt out.'
    );
    expect(SHOP_QUOTE_FOLLOWUP_STEPS.map((s) => s.delayMinutes)).toEqual([
      60, 1440, 4320, 10080, 20160
    ]);
  });
  it('fills only the allowed merge fields at send time', () => {
    const body = renderStepBody('Hi {{firstName}}, {{businessName}} here {{secret}}.', {
      firstName: 'Ana',
      businessName: 'Sample Remodeling Co.'
    });
    expect(body).toBe('Hi Ana, Sample Remodeling Co. here .');
  });
  it('estimate visit reminders are planned 24 hours and 2 hours before', () => {
    expect([...ESTIMATE_REMINDER_OFFSETS_MINUTES]).toEqual([1440, 120]);
    expect([...DEFAULT_ESTIMATE_OFFSETS_MINUTES]).toEqual([1440, 120]);
    const visit = new Date('2026-11-05T17:00:00Z');
    const times = planReminderTimes(
      visit,
      ESTIMATE_REMINDER_OFFSETS_MINUTES,
      new Date('2026-11-01T00:00:00Z')
    );
    expect(times).toEqual([new Date('2026-11-04T17:00:00Z'), new Date('2026-11-05T15:00:00Z')]);
    expect(ESTIMATE_REMINDER_DRAFT_TEMPLATE).toMatch(/\{business\}/);
  });
});

describe('review requests', () => {
  it('asks only completed jobs that have not been asked yet', () => {
    expect(reviewAskEligible({ status: 'completed', alreadyAsked: false })).toBe(true);
    expect(reviewAskEligible({ status: 'completed', alreadyAsked: true })).toBe(false);
    for (const s of ['scheduled', 'cancelled', 'no_show', null])
      expect(reviewAskEligible({ status: s, alreadyAsked: false })).toBe(false);
  });
  it('allows one follow-up in total and never two in one day', () => {
    const now = new Date('2026-10-26T18:00:00Z');
    expect(reviewFollowUpAllowed({ followUpsSent: 0, lastFollowUpAt: null, now })).toBe(true);
    expect(
      reviewFollowUpAllowed({
        followUpsSent: 1,
        lastFollowUpAt: new Date('2026-10-01T00:00:00Z'),
        now
      })
    ).toBe(false);
    expect(
      reviewFollowUpAllowed({
        followUpsSent: 1,
        lastFollowUpAt: new Date('2026-10-01T00:00:00Z'),
        now,
        maxFollowUps: 2
      })
    ).toBe(true);
    expect(
      reviewFollowUpAllowed({
        followUpsSent: 1,
        lastFollowUpAt: new Date(now.getTime() - 3_600_000),
        now,
        maxFollowUps: 2
      })
    ).toBe(false);
  });
  it('gives each customer a unique tracked link built from the one stored Google link', () => {
    const stored = 'https://g.page/r/sample-remodeling/review';
    const a = trackedReviewLink(stored, '11111111-1111-1111-1111-111111111111');
    const b = trackedReviewLink(stored, '22222222-2222-2222-2222-222222222222');
    expect(a).not.toBe(b);
    expect(a).toBe(trackedReviewLink(stored, '11111111-1111-1111-1111-111111111111'));
    expect(a.startsWith(stored)).toBe(true);
    expect(reviewMessage('Ana', 'Sample Remodeling Co.', a)).toContain(a);
  });
  it('the templates hold no link, no star filter, no sentiment check and no incentive', () => {
    for (const t of [REVIEW_ASK_DRAFT_TEMPLATE, REVIEW_FOLLOWUP_DRAFT_TEMPLATE]) {
      expect(templateProblem(t)).toBeNull();
      expect(t).not.toMatch(REVIEW_GATING_WORDS);
    }
    expect(REVIEW_ASK_DRAFT_TEMPLATE).toMatch(/STOP/);
  });
});

describe('referral asks', () => {
  it('follows VIPS order, asks "is there someone I can reach out to", and has no reward wording', () => {
    expect(referralWordingProblem(REFERRAL_VIPS_DRAFT_TEMPLATE)).toBeNull();
    expect(DEFAULT_TEMPLATE).toBe(REFERRAL_VIPS_DRAFT_TEMPLATE);
    expect(REFERRAL_VIPS_DRAFT_TEMPLATE).toMatch(/is there someone I can reach out to/i);
    expect(REFERRAL_VIPS_DRAFT_TEMPLATE).not.toMatch(/please recommend/i);
    expect(referralWordingProblem('Get a $50 gift card if you refer a friend')).toBe(
      'reward_or_payment_wording'
    );
    expect(referralWordingProblem('Please recommend us to someone')).toBe(
      'reward_or_payment_wording'
    );
    expect(referralWordingProblem('Is there someone I can reach out to? It was a pleasure.')).toBe(
      'not_vips_order'
    );
  });
  it('gives each customer a stable code that differs between customers and tenants', () => {
    const c1 = referralCodeFor('t1', 'c1');
    expect(c1).toMatch(/^KR-[0-9A-F]{8}$/);
    expect(referralCodeFor('t1', 'c1')).toBe(c1);
    expect(referralCodeFor('t1', 'c2')).not.toBe(c1);
    expect(referralCodeFor('t2', 'c1')).not.toBe(c1);
  });
  it('adds the code to the sent text without any reward wording', () => {
    const text = referralMessage('Ana', 'Sample Remodeling Co.', null, referralCodeFor('t1', 'c1'));
    expect(text).toContain('KR-');
    expect(text).toContain('Ana');
    expect(text).toContain('Sample Remodeling Co.');
    expect(referralWordingProblem(text)).toBeNull();
    expect(referralMessage('Ana', 'X', null)).not.toContain('KR-');
  });
});
