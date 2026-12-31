// SPEC-RR-01 rule 7. The words of a referral request. Pure, so a test can read every character.
// No reward, discount or payment wording ever appears here: rewards live in the referrals module.

import { REFERRAL_VIPS_DRAFT_TEMPLATE, referralCodeLine } from '../automations/message-rules';

export const TEMPLATE_MAX = 400;
// Default wording follows Bill Cates' VIPS order (value, important, permission, suggest) and lives in
// automations/message-rules.ts as draft wording for Abdullah to approve.
export const DEFAULT_TEMPLATE = REFERRAL_VIPS_DRAFT_TEMPLATE;

export function referralMessage(
  firstName: string,
  business: string,
  template: string | null,
  code?: string | null
): string {
  const source =
    template && template.trim() ? template.trim().slice(0, TEMPLATE_MAX) : DEFAULT_TEMPLATE;
  const text = source.replaceAll('{first_name}', firstName).replaceAll('{business}', business);
  return code ? `${text} ${referralCodeLine(code)}` : text;
}
