/**
 * Default outreach cadence and message wording. Every message is read and sent by a person.
 * Plain voice. The call to action is "See your free custom project". Brand line: "Kynetic Remodel, by Kynetic AI".
 */
export type TouchChannel = 'call' | 'linkedin' | 'instagram' | 'other';

export type TouchPlan = { seq: number; channel: TouchChannel; dayOffset: number; template: string };

export const DEFAULT_TOUCH_PLAN: TouchPlan[] = [
  {
    seq: 1,
    channel: 'call',
    dayOffset: 0,
    template:
      "Hi {{owner_first_name}}, I'm calling from Kynetic Remodel, by Kynetic AI. I found {{business_name}} on {{found_on}}. " +
      'I built a free custom project for you about {{main_problem}}. Can I send you the link?'
  },
  {
    seq: 2,
    channel: 'linkedin',
    dayOffset: 1,
    template:
      'Hi {{owner_first_name}}, I tried to reach {{business_name}} about {{main_problem}}. ' +
      'I built you a free custom project. See your free custom project: {{custom_project_url}}'
  },
  {
    seq: 3,
    channel: 'instagram',
    dayOffset: 3,
    template:
      'Hi {{owner_first_name}}, a short video walks through the project for {{business_name}}: {{loom_url}}. ' +
      'See your free custom project: {{custom_project_url}}'
  },
  {
    seq: 4,
    channel: 'call',
    dayOffset: 7,
    template:
      'Hi {{owner_first_name}}, Kynetic Remodel, by Kynetic AI again. I sent a free custom project for {{business_name}}. ' +
      'Did you get a chance to see it? If now is not a good time, say so and I will stop.'
  }
];

export type TemplateVars = {
  ownerName?: string | null;
  businessName: string;
  mainProblem?: string | null;
  secondProblem?: string | null;
  customProjectUrl?: string | null;
  loomUrl?: string | null;
  source?: string | null;
};

const FOUND_ON_DEFAULT = 'your Google business profile';

/** Placeholders that stay visible as "[x missing]" so nothing blank is pasted by accident. */
export function renderMessage(
  template: string,
  v: TemplateVars
): { text: string; missing: string[] } {
  const first = v.ownerName?.trim().split(/\s+/)[0] ?? '';
  const values: Record<string, string> = {
    owner_first_name: first || 'there',
    business_name: v.businessName,
    main_problem: v.mainProblem?.trim() ?? '',
    second_problem: v.secondProblem?.trim() ?? '',
    custom_project_url: v.customProjectUrl?.trim() ?? '',
    loom_url: v.loomUrl?.trim() ?? '',
    found_on: v.source && v.source !== 'manual' ? v.source.trim() : FOUND_ON_DEFAULT
  };
  const missing: string[] = [];
  const text = template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, key: string) => {
    const value = values[key];
    if (value) return value;
    if (!missing.includes(key)) missing.push(key);
    return `[${key} missing]`;
  });
  return { text, missing };
}
