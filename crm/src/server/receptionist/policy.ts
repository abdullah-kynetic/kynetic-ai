// SPEC-S4-A2. Pure rules for the AI receptionist: when to answer, what it may say, when a person takes
// over. No database, no provider, no clock. The stub "brain" is deterministic on purpose; an AI model is a
// later step and would have to pass the same tests.

export const ANSWER_MODES = ['after_hours_only', 'overflow', 'always'] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];

export const DEFAULT_ESCALATION_KEYWORDS = [
  'emergency',
  'flooding',
  'fire',
  'gas',
  'injury',
  'hurt',
  '911',
  'lawyer',
  'sue'
] as const;

/** Whether the receptionist picks up. `unanswered` means the office phone rang out. */
export function shouldAnswer(
  mode: AnswerMode,
  state: { isOpenNow: boolean; unanswered: boolean }
): boolean {
  if (mode === 'always') return true;
  if (!state.isOpenNow) return true;
  return mode === 'overflow' && state.unanswered;
}

export type ReceptionistSettingsInput = {
  enabled?: boolean;
  answerMode?: string;
  greeting?: string;
  maySay?: string | null;
  handoffNumberE164?: string | null;
  escalationKeywords?: string[];
};

export type ValidSettings = {
  enabled: boolean;
  answerMode: AnswerMode;
  greeting: string;
  maySay: string | null;
  handoffNumberE164: string | null;
  escalationKeywords: string[];
};

/** Returns the cleaned settings or a map of field errors. */
export function validateSettings(
  input: ReceptionistSettingsInput,
  base: ValidSettings
): { ok: true; value: ValidSettings } | { ok: false; errors: Record<string, string[]> } {
  const errors: Record<string, string[]> = {};
  const v = { ...base };
  if (input.enabled !== undefined) v.enabled = input.enabled;
  if (input.answerMode !== undefined) {
    if ((ANSWER_MODES as readonly string[]).includes(input.answerMode))
      v.answerMode = input.answerMode as AnswerMode;
    else errors.answerMode = ['unknown'];
  }
  if (input.greeting !== undefined) {
    const g = input.greeting.trim();
    if (g.length < 5) errors.greeting = ['too_short'];
    else if (g.length > 300) errors.greeting = ['too_long'];
    else v.greeting = g;
  }
  if (input.maySay !== undefined) {
    const m = input.maySay?.trim() ?? '';
    if (m.length > 1000) errors.maySay = ['too_long'];
    else v.maySay = m || null;
  }
  if (input.handoffNumberE164 !== undefined) {
    const n = input.handoffNumberE164?.trim() ?? '';
    if (!n) v.handoffNumberE164 = null;
    else if (!/^\+[1-9]\d{6,14}$/.test(n)) errors.handoffNumberE164 = ['not_e164'];
    else v.handoffNumberE164 = n;
  }
  if (input.escalationKeywords !== undefined) {
    const k = [...new Set(input.escalationKeywords.map((w) => w.trim().toLowerCase()))].filter(
      Boolean
    );
    if (k.length === 0) errors.escalationKeywords = ['required'];
    else if (k.length > 40 || k.some((w) => w.length > 40))
      errors.escalationKeywords = ['too_long'];
    else v.escalationKeywords = k;
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: v };
}

export type Reply = {
  text: string;
  /** Set when this turn ends the receptionist's part of the call. */
  end?: { outcome: 'handed_off' | 'needs_callback'; reason: string };
};

export const NO_PRICE_LINE =
  'I cannot give prices over the phone. I will ask someone to call you back with an answer.';
export const THANKS_LINE =
  'Thanks, I have written that down. Can I get your name and the best number to reach you?';
export const CLOSING_LINE = 'Thank you for calling. Someone will follow up with you.';

const PRICE = /\b(price|prices|cost|costs|quote|estimate|how much|rate|rates|fee)\b/i;
const PERSON = /\b(person|human|someone|somebody|manager|owner|operator|representative)\b/i;
const INFO = /\b(hours?|open|close|closed|address|where|located|location|area|service area)\b/i;

function hasKeyword(text: string, words: readonly string[]): string | null {
  const lower = text.toLowerCase();
  for (const w of words) {
    const re = new RegExp(
      `(?<![a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`,
      'i'
    );
    if (re.test(lower)) return w;
  }
  return null;
}

/** One reply to one caller turn. Says only what the client allowed; never a price, a time or a promise. */
export function replyTo(
  turn: string,
  s: Pick<ValidSettings, 'maySay' | 'handoffNumberE164' | 'escalationKeywords'>
): Reply {
  const word = hasKeyword(turn, s.escalationKeywords);
  if (word) {
    return s.handoffNumberE164
      ? {
          text: 'That sounds urgent. I am connecting you to a person now.',
          end: { outcome: 'handed_off', reason: `escalation: ${word}` }
        }
      : {
          text: 'That sounds urgent. I cannot reach a person from here, so I am flagging this for an immediate call back. If anyone is in danger, hang up and call 911.',
          end: { outcome: 'needs_callback', reason: `escalation: ${word}` }
        };
  }
  if (PRICE.test(turn))
    return { text: NO_PRICE_LINE, end: { outcome: 'needs_callback', reason: 'asked about price' } };
  if (PERSON.test(turn))
    return s.handoffNumberE164
      ? {
          text: 'Of course. I am connecting you to a person now.',
          end: { outcome: 'handed_off', reason: 'asked for a person' }
        }
      : {
          text: 'Of course. I will ask someone to call you back.',
          end: { outcome: 'needs_callback', reason: 'asked for a person' }
        };
  if (INFO.test(turn))
    return {
      text: s.maySay
        ? s.maySay
        : 'I do not have that in front of me. Someone will confirm it for you.'
    };
  return { text: THANKS_LINE };
}
