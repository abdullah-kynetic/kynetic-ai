import { describe, expect, it } from 'vitest';
import {
  effectiveCap,
  evaluateCounts,
  FREE_TIER,
  marketingRemaining,
  nextState,
  systemRemaining,
  upgradeReasons,
  warmupCap
} from '@/server/email';

// The budget rules behind SPEC-6-02-A14 and A15. Those ids stay pending until a broadcast test runs
// them end to end (these titles used to name A10 to A13, which the spec gives to other checks).
describe('SPEC-6-02 platform budget (Resend Free tier)', () => {
  it('marketing never uses the last 40 of the day, system email still goes', () => {
    expect(marketingRemaining({ todayTotal: 0, monthTotal: 0 })).toBe(60);
    expect(marketingRemaining({ todayTotal: 60, monthTotal: 60 })).toBe(0);
    expect(systemRemaining({ todayTotal: 60, monthTotal: 60 })).toBe(40);
    expect(systemRemaining({ todayTotal: 100, monthTotal: 100 })).toBe(0);
  });

  it('the monthly limit caps marketing too', () => {
    expect(marketingRemaining({ todayTotal: 0, monthTotal: 2990 })).toBe(10);
    expect(marketingRemaining({ todayTotal: 0, monthTotal: 3000 })).toBe(0);
  });

  it('the effective cap is the smallest of tenant, warm-up and platform', () => {
    expect(effectiveCap(500, warmupCap(1), 60)).toBe(50);
    expect(effectiveCap(500, warmupCap(20), 60)).toBe(60);
    expect(effectiveCap(30, warmupCap(40, 30), 60)).toBe(30);
    expect(warmupCap(5)).toBe(150);
  });

  it('the upgrade alert names its reasons and never buys anything', () => {
    const base = {
      last7DaysTotals: [10, 20],
      monthTotal: 100,
      reserveUsedDays: 0,
      scheduledFinishDelays: [],
      domainRequestedOverLimit: false
    };
    expect(upgradeReasons(base)).toEqual([]);
    expect(upgradeReasons({ ...base, last7DaysTotals: [80, 90, 100, 5] })).toEqual([
      'daily_use_high'
    ]);
    expect(upgradeReasons({ ...base, monthTotal: 2400 })).toEqual(['monthly_use_high']);
    expect(upgradeReasons({ ...base, scheduledFinishDelays: [4] })).toEqual([
      'broadcast_finishes_late'
    ]);
    expect(upgradeReasons({ ...base, domainRequestedOverLimit: true, reserveUsedDays: 1 })).toEqual(
      ['domain_limit_reached', 'system_reserve_used']
    );
    expect(FREE_TIER).toEqual({ daily: 100, monthly: 3000, systemReserve: 40 });
  });
});

describe('SPEC-6-06 deliverability evaluation', () => {
  it('SPEC-6-06-A2 below the 200-send minimum nothing is paused', () => {
    expect(
      evaluateCounts({ sent: 199, hardBounced: 50, complained: 5 }, { autopause: true }).state
    ).toBe('ok');
  });

  it('SPEC-6-06-A1 crossing the complaint threshold pauses; the warning line only warns', () => {
    expect(
      evaluateCounts({ sent: 1000, hardBounced: 0, complained: 1 }, { autopause: true }).state
    ).toBe('paused');
    expect(
      evaluateCounts({ sent: 1000, hardBounced: 0, complained: 0 }, { autopause: true }).state
    ).toBe('ok');
    expect(
      evaluateCounts({ sent: 2000, hardBounced: 0, complained: 1 }, { autopause: true }).state
    ).toBe('warning');
    expect(
      evaluateCounts({ sent: 1000, hardBounced: 40, complained: 0 }, { autopause: true }).state
    ).toBe('paused');
    expect(
      evaluateCounts({ sent: 1000, hardBounced: 25, complained: 0 }, { autopause: true }).state
    ).toBe('warning');
  });

  it('SPEC-6-06-A5 with autopause off the stream warns and never pauses', () => {
    const e = evaluateCounts({ sent: 1000, hardBounced: 100, complained: 5 }, { autopause: false });
    expect(e.state).toBe('warning');
  });

  it('a complaint on a new domain under the minimum is a warning', () => {
    expect(
      evaluateCounts(
        { sent: 50, hardBounced: 0, complained: 1 },
        { autopause: true, newDomainFirst100: true }
      ).state
    ).toBe('warning');
  });

  it('the state only moves up by itself', () => {
    expect(nextState('paused', 'ok')).toBe('paused');
    expect(nextState('ok', 'warning')).toBe('warning');
    expect(nextState('warning', 'paused')).toBe('paused');
  });
});
