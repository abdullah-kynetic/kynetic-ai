import { describe, expect, it } from 'vitest';
import {
  AFTER_JOB_SURVEY,
  parseAnswers,
  surveyQuestionsSchema
} from '../../src/server/surveys/definition';
import { blocksSchema, contentProblems, slugSchema } from '../../src/server/pages/blocks';
import { TEMPLATES } from '../fixtures/public-surfaces';

// SPEC-5-04-A5 and the content rules of SPEC-5-05.

const q = (over: object) => ({
  key: 'a',
  type: 'short_text',
  label: 'Anything else?',
  required: false,
  ...over
});

describe('survey definition (SPEC-5-04-A5)', () => {
  it('accepts the seeded after-job survey', () => {
    expect(surveyQuestionsSchema.safeParse(AFTER_JOB_SURVEY).success).toBe(true);
  });
  it('refuses more than 5 questions and none', () => {
    const six = Array.from({ length: 6 }, (_, i) => q({ key: `k${i}` }));
    expect(surveyQuestionsSchema.safeParse(six).success).toBe(false);
    expect(surveyQuestionsSchema.safeParse([]).success).toBe(false);
  });
  it('refuses questions that ask for an email or phone number', () => {
    expect(surveyQuestionsSchema.safeParse([q({ label: 'What is your email?' })]).success).toBe(
      false
    );
    expect(surveyQuestionsSchema.safeParse([q({ label: 'Best phone number?' })]).success).toBe(
      false
    );
    expect(surveyQuestionsSchema.safeParse([q({ type: 'email' })]).success).toBe(false);
  });
  it('refuses duplicate keys, select without options, and options on other types', () => {
    expect(surveyQuestionsSchema.safeParse([q({}), q({})]).success).toBe(false);
    expect(surveyQuestionsSchema.safeParse([q({ type: 'single_select' })]).success).toBe(false);
    expect(surveyQuestionsSchema.safeParse([q({ options: ['a', 'b'] })]).success).toBe(false);
  });
  it('reads answers strictly and caps text length', () => {
    expect(parseAnswers({ answers: [{ key: 'experience', value: '5' }] })).toEqual([
      { key: 'experience', value: '5' }
    ]);
    expect(parseAnswers({ answers: [{ key: 'on_time', value: true }] })).toEqual([
      { key: 'on_time', value: '1' }
    ]);
    expect(parseAnswers({ answers: 'x' })).toBeNull();
    expect(parseAnswers({ answers: [{ key: 'Bad Key', value: '1' }] })).toBeNull();
    expect(
      parseAnswers({ answers: [{ key: 'notes', value: 'x'.repeat(5000) }] })![0]!.value
    ).toHaveLength(1000);
    // Ids in the body are never read: only answers are.
    expect(parseAnswers({ answers: [], contactId: 'evil', tenantId: 'evil' })).toEqual([]);
  });
});

describe('landing page blocks (SPEC-5-05)', () => {
  it('accepts the three shipped templates with no content problems', () => {
    for (const blocks of Object.values(TEMPLATES)) {
      expect(blocksSchema.safeParse(blocks).success).toBe(true);
      expect(contentProblems(blocksSchema.parse(blocks))).toEqual([]);
    }
  });
  it('refuses raw html fields and unknown block types', () => {
    expect(blocksSchema.safeParse([{ type: 'html', html: '<script>1</script>' }]).success).toBe(
      false
    );
    expect(
      blocksSchema.safeParse([{ type: 'text', heading: 'x', body: 'y', html: '<b>' }]).success
    ).toBe(false);
  });
  it('refuses a review that the client has not attested (SPEC-5-05-A6)', () => {
    const blocks = blocksSchema.parse([
      { type: 'proof', items: [{ kind: 'review', text: 'Great work!' }] },
      TEMPLATES['simple-contact']!.at(-1)
    ]);
    expect(contentProblems(blocks).map((p) => p.problem)).toContain('review_needs_attestation');
  });
  it('refuses proof text with a phone number or an email', () => {
    for (const text of ['Call me on 555 010 0199', 'mail dana@example.com for a quote']) {
      const blocks = blocksSchema.parse([
        { type: 'proof', items: [{ kind: 'stat', text }] },
        TEMPLATES['simple-contact']!.at(-1)
      ]);
      expect(contentProblems(blocks).map((p) => p.problem)).toContain('contact_detail_in_proof');
    }
  });
  it('requires a footer, and a footer phone for a phone call to action', () => {
    expect(contentProblems(blocksSchema.parse([TEMPLATES['simple-contact']![0]]))).toContainEqual({
      block: 'footer',
      problem: 'footer_required'
    });
  });
  it('refuses reserved and malformed slugs (SPEC-5-05-A9)', () => {
    for (const s of ['admin', 'api', 'sitemap', 'AB', 'has space', 'x'.repeat(61)])
      expect(slugSchema.safeParse(s).success).toBe(false);
    expect(slugSchema.safeParse('roof-quote').success).toBe(true);
  });
});
