import {
  DEFAULT_ESCALATION_KEYWORDS,
  replyTo,
  validateSettings,
  type Reply,
  type ValidSettings
} from '../receptionist/policy';
import { REFERRAL_DISCLOSURE, STACK_LABELS, type SiteReceptionist } from './config';

// Per-site receptionist config -> the portal's existing receptionist settings (SPEC-S4-A2). The site config
// holds the extras (qualifying questions, renter transfer, stack choice); the saved settings keep the shape
// the portal already reads, so nothing parallel is built. Stub only: no ElevenLabs agent, no Retell agent,
// no Twilio number is created from here. Pure.

export const NOT_THE_PROVIDER_LINE = `No. ${REFERRAL_DISCLOSURE}`;

const BASE: ValidSettings = {
  enabled: false,
  answerMode: 'always',
  greeting: 'Thanks for calling. I am the automated assistant. How can I help?',
  maySay: null,
  handoffNumberE164: null,
  escalationKeywords: [...DEFAULT_ESCALATION_KEYWORDS]
};

export type MapResult =
  | { ok: true; settings: ValidSettings }
  | { ok: false; errors: Record<string, string[]> };

/** The settings the portal's receptionist stores for this site. `hasRenter` gates the transfer rule. */
export function toPortalSettings(r: SiteReceptionist, hasRenter: boolean): MapResult {
  const transfer = r.transferToRenter.enabled && hasRenter ? r.transferToRenter.numberE164 : null;
  const v = validateSettings(
    {
      enabled: r.enabled,
      answerMode: r.afterHours.answerMode,
      greeting: r.greeting,
      maySay: `${REFERRAL_DISCLOSURE} ${r.afterHours.closedMessage}`.slice(0, 1000),
      handoffNumberE164: transfer,
      escalationKeywords: r.transferToRenter.urgentKeywords.length
        ? r.transferToRenter.urgentKeywords
        : [...DEFAULT_ESCALATION_KEYWORDS]
    },
    BASE
  );
  return v.ok ? { ok: true, settings: v.value } : { ok: false, errors: v.errors };
}

const IDENTITY =
  /\b(are you|is this|who is this|who are you|you the)\b.*\b(contractor|company|business|licensed|insured|bonded|provider)\b|\b(licensed|insured|bonded)\b|\bwho (are you|is this)\b/i;

/** One reply. Anything about who we are gets the honest answer first; the rest is the portal's own rules. */
export function replyForSite(turn: string, r: SiteReceptionist, hasRenter: boolean): Reply {
  if (IDENTITY.test(turn)) return { text: NOT_THE_PROVIDER_LINE };
  const mapped = toPortalSettings(r, hasRenter);
  const s = mapped.ok ? mapped.settings : BASE;
  return replyTo(turn, s);
}

/** The ordered script a voice stack follows: disclosure, greeting, questions, then the close. */
export function callScript(r: SiteReceptionist): string[] {
  return [
    r.greeting,
    REFERRAL_DISCLOSURE,
    ...r.qualifyingQuestions.map((q) => q.question),
    'Thank you. I have passed this to a local provider, who will call you back.'
  ];
}

/** What the runbook and the portal screen show about the stack choice. */
export function stackSummary(r: SiteReceptionist): string {
  return `${STACK_LABELS[r.stack]}. Config only: no agent exists until Abdullah approves it.`;
}
