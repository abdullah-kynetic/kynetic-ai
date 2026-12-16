import { describe, expect, it } from 'vitest';
import { checkSequence } from '@/server/automations/editing';
import {
  SHOP_QUOTE_FOLLOWUP_STEPS,
  quoteFollowUpWhen
} from '@/server/automations/quote-followup-steps';
describe('shop quote follow-up cadence', () => {
  it('is 1 hour, then day 1, 3, 7 and 14, with no cash wording', () => {
    expect(SHOP_QUOTE_FOLLOWUP_STEPS.map((s) => s.delayMinutes)).toEqual([
      60,
      24 * 60,
      3 * 24 * 60,
      7 * 24 * 60,
      14 * 24 * 60
    ]);
    expect(checkSequence(SHOP_QUOTE_FOLLOWUP_STEPS)).toEqual({});
    const copy = SHOP_QUOTE_FOLLOWUP_STEPS.map((s) => s.body)
      .join('\n')
      .toLowerCase();
    expect(copy).not.toMatch(/\bcash\b/);
    expect(copy).toContain('reply stop');
  });

  it('counts each step from enrollment, not from the previous text', () => {
    const enrolled = new Date('2026-12-01T15:00:00Z');
    expect(quoteFollowUpWhen(enrolled, 60).toISOString()).toBe('2026-12-01T16:00:00.000Z');
    expect(quoteFollowUpWhen(enrolled, 14 * 24 * 60).toISOString()).toBe(
      '2026-12-15T15:00:00.000Z'
    );
  });
});
