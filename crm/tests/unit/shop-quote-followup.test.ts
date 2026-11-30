import { describe, expect, it } from 'vitest';
import { checkSequence } from '@/server/automations/editing';
import {
  SHOP_QUOTE_FOLLOWUP_STEPS,
  quoteFollowUpWhen
} from '@/server/automations/quote-followup-steps';
import { shopAwayCovers } from '@/server/shop/away';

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

describe('shop away covers the saved dates only', () => {
  const alerts = { urgentCalls: true, quoteReplies: true, pickupsWaiting: false };
  const on = {
    enabled: true,
    from: '2026-12-01',
    until: '2026-12-05',
    dailySummary: true,
    alerts
  };

  it('holds the shop on a date inside the range', () => {
    expect(shopAwayCovers(on, new Date('2026-12-03T18:00:00Z'), 'UTC')).toBe(true);
  });

  it('does not hold the shop before, after, or when the switch is off', () => {
    expect(shopAwayCovers(on, new Date('2026-11-30T18:00:00Z'), 'UTC')).toBe(false);
    expect(shopAwayCovers(on, new Date('2026-12-06T18:00:00Z'), 'UTC')).toBe(false);
    expect(shopAwayCovers({ ...on, enabled: false }, new Date('2026-12-03T18:00:00Z'), 'UTC')).toBe(
      false
    );
  });
});
