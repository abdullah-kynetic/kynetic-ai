import { checkWindow, DEFAULT_WINDOW } from '../consent/quiet-hours';
import {
  defaultsFor,
  templateProblem,
  writeSchema,
  type RecipeKey
} from '../automations/recipe-registry';
import { validateMissedCallBody } from '../missed-call/template';
import type { LeadSiteConfig } from './config';

// The AI-native flows a lead site runs, expressed as the portal's own recipes and settings. Nothing here
// sends: every send still passes the portal's outbound gate (OUTBOUND_ENABLED=false, consent, DNC and quiet
// hours). Pure.

export type FlowPlan = {
  /** The portal feature this switches on. */
  key: 'speed_to_lead' | 'missed_call_textback' | 'quote_followup' | 'review_ask';
  label: string;
  /** The module the tenant needs. `reviews` is part of the base portal. */
  module: string | null;
  /** Recipe key when the flow is an automation recipe. */
  recipe: RecipeKey | null;
  settings: Record<string, unknown>;
  /** Plain words for the owner and for the proof report. */
  summary: string;
  trigger: string;
};

const SPEED_TO_LEAD =
  'Hi {{firstName}}, this is an automated message from {{businessName}}, a referral service. We passed your {{serviceName}} request to a local provider, who will contact you. Reply STOP to opt out.';
const QUOTE_FOLLOWUP =
  'Hi {{firstName}}, this is {{businessName}}, a referral service. Checking that the local provider got back to you about {{serviceName}}. Reply STOP to opt out.';
// The portal's Missed Call Text Back (missed-call/service.ts) uses {business}, not {{merge}} fields.
const MISSED_CALL =
  'Sorry we missed your call to {business}. We are a referral service and pass requests to a local provider. Reply with what you need and they will follow up. Reply STOP to opt out.';

export function planFlows(site: Pick<LeadSiteConfig, 'serviceLabel'>): FlowPlan[] {
  const plan: FlowPlan[] = [
    {
      key: 'speed_to_lead',
      label: 'Speed to Lead',
      module: 'alex_core',
      recipe: 'speed_to_lead',
      settings: {
        ...defaultsFor('speed_to_lead'),
        delayMinutes: 1,
        messageTemplate: SPEED_TO_LEAD
      },
      summary:
        'A new form lead gets one short reply within a minute, saying a local provider will follow up.',
      trigger: 'A lead arrives from the site form.'
    },
    {
      key: 'missed_call_textback',
      label: 'Missed Call Text Back (part of Speed to Lead)',
      module: 'missed_call_textback',
      recipe: null,
      settings: { enabled: true, body: MISSED_CALL, delaySeconds: 60, windowMinutes: 240 },
      summary:
        'A call to the tracking number that nobody answers gets one text asking what the caller needs.',
      trigger: 'A tracking-number call ends as missed.'
    },
    {
      key: 'quote_followup',
      label: 'Quote follow-up',
      module: 'quote_followup',
      recipe: 'quote_followup',
      settings: {
        ...defaultsFor('quote_followup'),
        followUpDays: 2,
        maxAttempts: 2,
        messageTemplate: QUOTE_FOLLOWUP
      },
      summary:
        'Two days after the provider is told about a lead with no update, one check-in goes to the lead.',
      trigger: 'A lead sits in the quote stage with no update.'
    },
    {
      key: 'review_ask',
      label: 'Review or referral ask',
      module: null,
      recipe: null,
      settings: {
        autoRequestEnabled: true,
        delayMinutes: 1440,
        windowDays: 90,
        channelPreference: 'sms_then_email',
        messageTemplate: null
      },
      summary:
        'When the renter marks a job done, the customer is asked for a review (the Google link goes to everyone, no star filter).',
      trigger: 'The renter marks a job done.'
    }
  ];
  void site;
  return plan;
}

/** Every plan must pass the same schemas the portal enforces, so a bad template fails in tests, not in prod. */
export function planProblems(plan: FlowPlan[]): string[] {
  const out: string[] = [];
  for (const p of plan) {
    if (p.key === 'missed_call_textback') {
      const v = validateMissedCallBody(String(p.settings.body));
      if (!v.ok) out.push(`${p.key}: ${v.error}`);
      continue;
    }
    if (!p.recipe) continue;
    const r = writeSchema(p.recipe).safeParse(p.settings);
    if (!r.success) out.push(`${p.key}: ${r.error.issues.map((i) => i.message).join(', ')}`);
    const t =
      typeof p.settings.messageTemplate === 'string'
        ? templateProblem(p.settings.messageTemplate)
        : null;
    if (t) out.push(`${p.key}: ${t}`);
  }
  return out;
}

/** Whether a message may go out at `at` for a lead in `tz`. Same 8am to 9pm window the portal gate uses. */
export function sendWindow(at: Date, tz: string) {
  return checkWindow(at, tz, DEFAULT_WINDOW);
}
