import { describe, expect, it, vi } from 'vitest';
import {
  broadcastDailyCapacity,
  estimateFinish,
  finishDelayDays,
  FREE_TIER,
  raiseUpgradeAlerts,
  upgradeAlert,
  upgradeReasons,
  type AlertRecorder,
  type UpgradeAlert,
  type UpgradeReason
} from '@/server/email';

// SPEC-6-02 section 3 "Upgrade trigger". The recorder stands in for the staff notice table, which
// keeps one row per dedupe key (the integration test checks the real one).
function dedupingRecorder() {
  const rows = new Map<string, UpgradeAlert>();
  const record: AlertRecorder = async (a) => {
    if (rows.has(a.key)) return false;
    rows.set(a.key, a);
    return true;
  };
  return { rows, record };
}

const DAY1 = new Date('2026-12-17T09:00:00Z');
const DAY1_LATER = new Date('2026-12-17T22:00:00Z');
const DAY2 = new Date('2026-12-18T01:00:00Z');

const ALL: UpgradeReason[] = [
  'daily_use_high',
  'monthly_use_high',
  'broadcast_finishes_late',
  'domain_limit_reached',
  'system_reserve_used'
];

describe('SPEC-6-02 upgrade alert', () => {
  it('SPEC-6-02-A15 each upgrade-trigger condition raises exactly one alert per day and nothing is purchased or changed', async () => {
    // each condition on its own yields its own reason
    const none = {
      last7DaysTotals: [0],
      monthTotal: 0,
      reserveUsedDays: 0,
      scheduledFinishDelays: [],
      domainRequestedOverLimit: false
    };
    expect(upgradeReasons(none)).toEqual([]);
    expect(upgradeReasons({ ...none, last7DaysTotals: [80, 85, 90, 10] })).toEqual([
      'daily_use_high'
    ]);
    expect(upgradeReasons({ ...none, last7DaysTotals: [80, 85, 10] })).toEqual([]);
    expect(upgradeReasons({ ...none, monthTotal: 2400 })).toEqual(['monthly_use_high']);
    expect(upgradeReasons({ ...none, scheduledFinishDelays: [4] })).toEqual([
      'broadcast_finishes_late'
    ]);
    expect(upgradeReasons({ ...none, scheduledFinishDelays: [3] })).toEqual([]);
    expect(upgradeReasons({ ...none, domainRequestedOverLimit: true })).toEqual([
      'domain_limit_reached'
    ]);
    expect(upgradeReasons({ ...none, reserveUsedDays: 1 })).toEqual(['system_reserve_used']);

    const limits = { ...FREE_TIER };
    const before = JSON.stringify(limits);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { rows, record } = dedupingRecorder();

    // first run of the day: one alert per reason, even when a reason is passed twice
    expect(
      await raiseUpgradeAlerts([...ALL, 'daily_use_high'], { now: DAY1, limits, record })
    ).toEqual(ALL);
    expect(rows.size).toBe(5);
    // later the same day: nothing new
    expect(await raiseUpgradeAlerts(ALL, { now: DAY1_LATER, limits, record })).toEqual([]);
    expect(rows.size).toBe(5);
    // the next UTC day: each again, once
    expect(await raiseUpgradeAlerts(['monthly_use_high'], { now: DAY2, limits, record })).toEqual([
      'monthly_use_high'
    ]);
    expect(await raiseUpgradeAlerts(['monthly_use_high'], { now: DAY2, limits, record })).toEqual(
      []
    );
    expect(rows.size).toBe(6);

    // an alert only: no network call, the limits are untouched, and the text says so
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
    expect(JSON.stringify(limits)).toBe(before);
    for (const a of rows.values()) {
      expect(a.title).toBe('Email plan: an upgrade is recommended');
      expect(a.body).toContain('Nothing was bought or changed.');
      expect(a.body).toContain('100 emails a day and 3000 a month');
      expect(a.body).not.toMatch(/\$\d/);
    }
  });

  it('names the reason and keys the alert by reason and UTC day', () => {
    const a = upgradeAlert('system_reserve_used', DAY1, FREE_TIER);
    expect(a.key).toBe('email.upgrade_recommended:system_reserve_used:2026-12-17');
    expect(a.body).toMatch(/reserve kept for sign-in/);
  });

  it('estimates the finish from the smallest daily limit', () => {
    // a domain a month old on the free tier: the platform's 60 a day is the limit
    expect(
      broadcastDailyCapacity({ throttlePerHour: 500, domainAgeDays: 40, tenantDailyCap: 500 })
    ).toBe(60);
    // a new domain: warm-up allows 50 a day
    expect(
      broadcastDailyCapacity({ throttlePerHour: 500, domainAgeDays: 1, tenantDailyCap: 500 })
    ).toBe(50);
    expect(finishDelayDays(0, 60)).toBe(0);
    expect(finishDelayDays(60, 60)).toBe(0);
    expect(finishDelayDays(61, 60)).toBe(1);
    expect(finishDelayDays(10, 0)).toBe(Infinity);
    const e = estimateFinish(
      1000,
      { throttlePerHour: 500, domainAgeDays: 40, tenantDailyCap: 500, start: DAY1 },
      FREE_TIER
    );
    expect(e).toEqual({ perDay: 60, finishDelayDays: 16, finishesOn: '2027-01-02' });
  });
});
