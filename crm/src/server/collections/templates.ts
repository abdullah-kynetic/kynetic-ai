// SPEC-3-09 section 7. Reminder text is fixed and factual: a business reminding its own customer of an
// invoice it already sent. The only variables are the customer's first name, the business name, the
// invoice number, the balance and the pay link. There is no free text from AI, and nothing here mentions
// fees, legal steps or third parties. Every body (drafted or edited by the owner) is checked against the
// banned phrases before it can be approved or sent.

export const BANNED_PHRASES = [
  'lien',
  'lawsuit',
  'credit bureau',
  'collections agency',
  'attorney',
  'legal action'
] as const;

/** The banned phrases found in a text, case-insensitive and on word boundaries. */
export function bannedPhrasesIn(text: string): string[] {
  const t = text.toLowerCase().replace(/\s+/g, ' ');
  return BANNED_PHRASES.filter((p) => new RegExp(`\\b${p.replace(' ', '\\s+')}s?\\b`, 'i').test(t));
}

export type ReminderVars = {
  firstName: string;
  business: string;
  invoiceNumber: string;
  balance: string;
  link: string;
};

const TEMPLATES: Record<number, (v: ReminderVars) => string> = {
  1: (v) =>
    `Hi ${v.firstName}, a friendly reminder from ${v.business} that invoice ${v.invoiceNumber} has a balance of ${v.balance}. You can pay here: ${v.link}`,
  2: (v) =>
    `Hi ${v.firstName}, invoice ${v.invoiceNumber} from ${v.business} still shows a balance of ${v.balance}. If you have already paid, thank you and please ignore this. Pay here: ${v.link}`,
  3: (v) =>
    `Hi ${v.firstName}, following up on invoice ${v.invoiceNumber} from ${v.business}, balance ${v.balance}. If something about the invoice is not right, just reply and we will sort it out. Pay here: ${v.link}`
};

/** The reminder body for a step. Steps after 3 reuse the step 3 wording. */
export function reminderBody(step: number, v: ReminderVars): string {
  const t = TEMPLATES[Math.min(Math.max(step, 1), 3)]!;
  return t(v).slice(0, 1600);
}
