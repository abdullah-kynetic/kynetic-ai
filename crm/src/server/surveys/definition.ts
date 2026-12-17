import { z } from 'zod';

// SPEC-5-04 section 3. One to five questions. No question type can collect an email or phone number.

export const QUESTION_TYPES = [
  'rating_5',
  'nps_10',
  'yes_no',
  'short_text',
  'single_select'
] as const;

const questionSchema = z.strictObject({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,39}$/),
  type: z.enum(QUESTION_TYPES),
  label: z.string().min(1).max(200),
  required: z.boolean().default(false),
  options: z.array(z.string().min(1).max(100)).min(2).max(10).optional()
});

export const surveyQuestionsSchema = z
  .array(questionSchema)
  .min(1)
  .max(5)
  .superRefine((qs, ctx) => {
    const seen = new Set<string>();
    qs.forEach((q, i) => {
      if (seen.has(q.key))
        ctx.addIssue({ code: 'custom', message: 'duplicate_key', path: [i, 'key'] });
      seen.add(q.key);
      if (q.type === 'single_select' && !q.options)
        ctx.addIssue({ code: 'custom', message: 'options_required', path: [i, 'options'] });
      if (q.type !== 'single_select' && q.options)
        ctx.addIssue({ code: 'custom', message: 'options_not_allowed', path: [i, 'options'] });
      // No free personal-data questions: a survey is not a second lead form.
      if (/\b(e-?mail|phone|mobile|cell|ssn|social security)\b/i.test(q.label))
        ctx.addIssue({ code: 'custom', message: 'personal_data_question', path: [i, 'label'] });
    });
  });
export type SurveyQuestion = z.output<typeof surveyQuestionsSchema>[number];

export const AFTER_JOB_SURVEY: SurveyQuestion[] = [
  { key: 'experience', type: 'rating_5', label: 'How was your experience?', required: true },
  { key: 'on_time', type: 'yes_no', label: 'Did we show up on time?', required: false },
  { key: 'notes', type: 'short_text', label: 'Anything we should know?', required: false }
];

export type RawAnswer = { key: string; value: string };

export function parseAnswers(body: unknown): RawAnswer[] | null {
  const list = (body as { answers?: unknown } | null)?.answers;
  if (!Array.isArray(list) || list.length > 5) return null;
  const out: RawAnswer[] = [];
  for (const a of list) {
    const key = (a as { key?: unknown })?.key;
    const value = (a as { value?: unknown })?.value;
    if (typeof key !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(key)) return null;
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean')
      return null;
    // Booleans from yes/no become 1 and 0.
    const v = typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
    // Keep tabs and newlines in comments; drop other control characters.
    // eslint-disable-next-line no-control-regex
    const clean = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
    out.push({ key, value: clean.slice(0, 1000) });
  }
  return out;
}
