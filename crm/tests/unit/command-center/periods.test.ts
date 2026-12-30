import { describe, expect, it } from "vitest";
import {
  addDays,
  chicagoDay,
  chicagoDayStartUtc,
  occurrencesInPeriod,
  periodOf,
  plannedOccurrences,
  previousPeriod,
  validateRule,
  weekStart,
  type RepeatRule,
} from "@/server/command-center/periods";

const daily: RepeatRule = { cadence: "daily", weekdays: [], monthDay: null };
const weekly = (weekdays: number[]): RepeatRule => ({
  cadence: "weekly",
  weekdays,
  monthDay: null,
});
const monthly = (monthDay: number): RepeatRule => ({
  cadence: "monthly",
  weekdays: [],
  monthDay,
});

describe("Chicago day boundaries", () => {
  it("uses the Chicago calendar day, not the UTC day (winter, UTC-6)", () => {
    // 05:59 UTC on Dec 25 is 23:59 on Dec 24 in Chicago; 06:00 UTC is Dec 25 00:00.
    expect(chicagoDay(new Date("2026-12-25T05:59:59Z"))).toBe("2026-12-24");
    expect(chicagoDay(new Date("2026-12-25T06:00:00Z"))).toBe("2026-12-25");
  });

  it("uses UTC-5 in summer (daylight time)", () => {
    expect(chicagoDay(new Date("2026-07-01T04:59:59Z"))).toBe("2026-06-30");
    expect(chicagoDay(new Date("2026-07-01T05:00:00Z"))).toBe("2026-07-01");
  });

  it("handles the spring-forward and fall-back days (23 and 25 hours)", () => {
    // 2026-03-08 spring forward: midnight Chicago is 06:00 UTC, next midnight is 05:00 UTC.
    expect(chicagoDayStartUtc("2026-03-08").toISOString()).toBe(
      "2026-03-08T06:00:00.000Z",
    );
    expect(chicagoDayStartUtc("2026-03-09").toISOString()).toBe(
      "2026-03-09T05:00:00.000Z",
    );
    // 2026-11-01 fall back.
    expect(chicagoDayStartUtc("2026-11-01").toISOString()).toBe(
      "2026-11-01T05:00:00.000Z",
    );
    expect(chicagoDayStartUtc("2026-11-02").toISOString()).toBe(
      "2026-11-02T06:00:00.000Z",
    );
    expect(chicagoDay(new Date("2026-11-01T06:30:00Z"))).toBe("2026-11-01");
    expect(chicagoDay(new Date("2026-11-02T05:59:00Z"))).toBe("2026-11-01");
  });

  it("is not the Pacific day: 01:00 Chicago is still the previous day in Pacific", () => {
    expect(chicagoDay(new Date("2026-12-24T07:00:00Z"))).toBe("2026-12-24");
  });
});

describe("periods", () => {
  it("weeks run Monday to Sunday", () => {
    expect(weekStart("2026-12-24")).toBe("2026-12-21"); // Thursday -> Monday
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21"); // Sunday belongs to the week before Monday
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
  });

  it("month and week edges, including the year end", () => {
    expect(periodOf("month", "2026-12-31")).toEqual({
      kind: "month",
      start: "2026-12-01",
      endExclusive: "2027-01-01",
    });
    expect(previousPeriod(periodOf("month", "2027-01-15")).start).toBe(
      "2026-12-01",
    );
    expect(previousPeriod(periodOf("week", "2026-12-24")).start).toBe(
      "2026-12-14",
    );
    expect(previousPeriod(periodOf("day", "2027-01-01")).start).toBe(
      "2026-12-31",
    );
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("rules", () => {
  it("rejects a weekly rule without weekdays and a monthly rule without a day", () => {
    expect(validateRule(weekly([]))).toMatch(/weekday/i);
    expect(
      validateRule({ cadence: "monthly", weekdays: [], monthDay: null }),
    ).toMatch(/day/i);
    expect(validateRule(monthly(32))).not.toBeNull();
    expect(validateRule(weekly([1, 3]))).toBeNull();
    expect(validateRule(monthly(31))).toBeNull();
  });

  it("weekly picks only the chosen weekdays", () => {
    const week = periodOf("week", "2026-12-24");
    expect(occurrencesInPeriod(weekly([1, 3, 5]), week)).toEqual([
      "2026-12-21",
      "2026-12-23",
      "2026-12-25",
    ]);
    expect(occurrencesInPeriod(weekly([0]), week)).toEqual(["2026-12-27"]); // Sunday ends the week
  });

  it("monthly uses the last day of a short month", () => {
    expect(
      occurrencesInPeriod(monthly(31), periodOf("month", "2027-02-10")),
    ).toEqual(["2027-02-28"]);
    expect(
      occurrencesInPeriod(monthly(31), periodOf("month", "2028-02-10")),
    ).toEqual(["2028-02-29"]);
    expect(
      occurrencesInPeriod(monthly(30), periodOf("month", "2026-04-10")),
    ).toEqual(["2026-04-30"]);
    expect(
      occurrencesInPeriod(monthly(15), periodOf("month", "2026-12-01")),
    ).toEqual(["2026-12-15"]);
  });
});

describe("plannedOccurrences (refill)", () => {
  it("daily fills today once, and not again the same day", () => {
    const first = plannedOccurrences({
      rule: daily,
      createdOn: "2026-12-20",
      lastPeriodStart: null,
      today: "2026-12-24",
    });
    expect(first.dueDays).toEqual(["2026-12-24"]);
    const again = plannedOccurrences({
      rule: daily,
      createdOn: "2026-12-20",
      lastPeriodStart: "2026-12-24",
      today: "2026-12-24",
    });
    expect(again.dueDays).toEqual([]);
  });

  it("daily does not backfill missed days; it only makes today", () => {
    const p = plannedOccurrences({
      rule: daily,
      createdOn: "2026-12-01",
      lastPeriodStart: "2026-12-20",
      today: "2026-12-24",
    });
    expect(p.dueDays).toEqual(["2026-12-24"]);
  });

  it("daily is not made before the day it was created", () => {
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-25",
        lastPeriodStart: null,
        today: "2026-12-24",
      }).dueDays,
    ).toEqual([]);
  });

  it("the day flips at Chicago midnight, not UTC midnight", () => {
    // 2026-12-25T05:30Z is still Dec 24 in Chicago, so a daily task is still the Dec 24 copy.
    const today = chicagoDay(new Date("2026-12-25T05:30:00Z"));
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-24",
        today,
      }).dueDays,
    ).toEqual([]);
    const next = chicagoDay(new Date("2026-12-25T06:01:00Z"));
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-24",
        today: next,
      }).dueDays,
    ).toEqual(["2026-12-25"]);
  });

  it("weekly fills the whole week at its start; a task made mid-week skips earlier weekdays", () => {
    const rule = weekly([1, 3, 5]);
    // Made on Wednesday 23rd: Monday 21st is before it was made.
    const p = plannedOccurrences({
      rule,
      createdOn: "2026-12-23",
      lastPeriodStart: null,
      today: "2026-12-23",
    });
    expect(p.dueDays).toEqual(["2026-12-23", "2026-12-25"]);
    expect(p.periodStarts).toEqual(["2026-12-21"]);
    // Next Monday it refills the new week.
    const next = plannedOccurrences({
      rule,
      createdOn: "2026-12-23",
      lastPeriodStart: "2026-12-21",
      today: "2026-12-28",
    });
    expect(next.dueDays).toEqual(["2026-12-28", "2026-12-30", "2027-01-01"]);
  });

  it("weekly catches up on missed weeks, oldest first, and no further back than creation", () => {
    const p = plannedOccurrences({
      rule: weekly([2]),
      createdOn: "2026-12-01",
      lastPeriodStart: "2026-12-07",
      today: "2026-12-24",
    });
    expect(p.dueDays).toEqual(["2026-12-15", "2026-12-22"]);
  });

  it("monthly fills the month at its start and handles the year turn", () => {
    const rule = monthly(5);
    const dec = plannedOccurrences({
      rule,
      createdOn: "2026-11-20",
      lastPeriodStart: "2026-11-01",
      today: "2026-12-01",
    });
    expect(dec.dueDays).toEqual(["2026-12-05"]);
    const jan = plannedOccurrences({
      rule,
      createdOn: "2026-11-20",
      lastPeriodStart: "2026-12-01",
      today: "2027-01-01",
    });
    expect(jan.dueDays).toEqual(["2027-01-05"]);
  });

  it("monthly made after its day this month waits for next month", () => {
    const p = plannedOccurrences({
      rule: monthly(5),
      createdOn: "2026-12-10",
      lastPeriodStart: null,
      today: "2026-12-10",
    });
    expect(p.dueDays).toEqual([]);
    expect(p.periodStarts).toEqual(["2026-12-01"]);
  });

  it("never goes back more than twelve periods", () => {
    const p = plannedOccurrences({
      rule: monthly(1),
      createdOn: "2020-01-01",
      lastPeriodStart: null,
      today: "2026-12-24",
    });
    expect(p.dueDays).toHaveLength(12);
    expect(p.dueDays[11]).toBe("2026-12-01");
  });
});
