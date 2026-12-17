import { describe, expect, it } from 'vitest';
import {
  assertConfirmedAmounts,
  assertTestModeOnly,
  assertValidPlan,
  canTransition,
  nextAutomaticState,
  SUBSCRIPTION_STATES
} from '@/server/billing/kynetic-billing-state';

describe('SPEC-3-02-A8 billing state machine', () => {
  it('SPEC-3-02-A8 allows the documented moves and rejects the rest', () => {
    expect(canTransition('active', 'past_due')).toBe(true);
    expect(canTransition('past_due', 'grace')).toBe(true);
    expect(canTransition('grace', 'suspension_proposed')).toBe(true);
    expect(canTransition('suspension_proposed', 'suspended')).toBe(true);
    expect(canTransition('active', 'suspended')).toBe(false);
    expect(canTransition('pending', 'past_due')).toBe(false);
    for (const s of SUBSCRIPTION_STATES) expect(canTransition('canceled', s)).toBe(false);
  });
});

describe('SPEC-3-02-A5 the daily job never suspends on its own', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  it('SPEC-3-02-A5 moves past_due to grace, grace to suspension_proposed only after the grace days', () => {
    const since = new Date('2026-12-10T00:00:00Z');
    expect(
      nextAutomaticState('past_due', {
        pastDueSince: since,
        graceDays: 7,
        now
      })
    ).toBe('grace');
    expect(nextAutomaticState('grace', { pastDueSince: since, graceDays: 7, now })).toBe(
      'suspension_proposed'
    );
    expect(nextAutomaticState('grace', { pastDueSince: since, graceDays: 30, now })).toBe('grace');
  });
  it('SPEC-3-02-A5 never returns suspended from any state', () => {
    for (const s of SUBSCRIPTION_STATES.filter((x) => x !== 'suspended')) {
      const out = nextAutomaticState(s, {
        pastDueSince: new Date(0),
        graceDays: 0,
        now
      });
      expect(out).not.toBe('suspended');
    }
  });
});

describe('SPEC-3-02-A1 plan rules, no default amounts', () => {
  const ok = { setupMinor: 300, monthlyMinor: 100, graceDays: 5 };
  it('SPEC-3-02-A1 the schedule must add up to the setup amount', () => {
    expect(() =>
      assertValidPlan({
        ...ok,
        setupSchedule: [
          { label: 'a', amountMinor: 100, trigger: 'on_start' },
          { label: 'b', amountMinor: 200, trigger: 'on_go_live' }
        ]
      })
    ).not.toThrow();
    expect(() =>
      assertValidPlan({
        ...ok,
        setupSchedule: [{ label: 'a', amountMinor: 100, trigger: 'on_start' }]
      })
    ).toThrow();
    expect(() =>
      assertValidPlan({
        ...ok,
        setupSchedule: [{ label: 'a', amountMinor: 300, trigger: 'date' }]
      })
    ).toThrow();
  });
  it('SPEC-3-02-A1 rejects fractions and negatives', () => {
    expect(() => assertValidPlan({ ...ok, setupMinor: 1.5, setupSchedule: [] })).toThrow();
    expect(() =>
      assertValidPlan({
        ...ok,
        graceDays: -1,
        setupSchedule: [{ label: 'a', amountMinor: 300, trigger: 'on_start' }]
      })
    ).toThrow();
  });
  it('SPEC-3-02-A2 confirmed amounts must equal the plan', () => {
    expect(() => assertConfirmedAmounts(ok, { setupMinor: 300, monthlyMinor: 100 })).not.toThrow();
    expect(() => assertConfirmedAmounts(ok, { setupMinor: 300, monthlyMinor: 101 })).toThrow();
  });
});

describe('SPEC-3-02-A6 test mode only', () => {
  it('SPEC-3-02-A6 refuses live keys and live-mode events', () => {
    expect(() => assertTestModeOnly({ keys: ['sk_test_123'] })).not.toThrow();
    expect(() => assertTestModeOnly({ keys: ['sk_live_123'] })).toThrow();
    expect(() => assertTestModeOnly({ keys: ['rk_live_123'] })).toThrow();
    expect(() => assertTestModeOnly({ keys: [], livemode: true })).toThrow();
  });
});
