// SPEC-RR-01 rule 7. The words of a referral request. Pure, so a test can read every character.
// No reward, discount or payment wording ever appears here: rewards live in the referrals module.

export const TEMPLATE_MAX = 400;
export const DEFAULT_TEMPLATE =
  "Hi {first_name}, thanks again for choosing {business}. If you know someone who needs help with a project, we'd be glad to take care of them too. No pressure at all.";

export function referralMessage(
  firstName: string,
  business: string,
  template: string | null
): string {
  const source =
    template && template.trim() ? template.trim().slice(0, TEMPLATE_MAX) : DEFAULT_TEMPLATE;
  return source.replaceAll('{first_name}', firstName).replaceAll('{business}', business);
}
