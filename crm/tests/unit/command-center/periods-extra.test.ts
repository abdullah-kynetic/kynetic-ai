import { describe, expect, it, vi } from "vitest";
import {
  MAX_CATCH_UP_PERIODS,
  addDays,
  addMonths,
  cadencePeriodKind,
  chicagoDay,
  daysInMonth,
  monthStart,
  occurrencesInPeriod,
  periodOf,
  plannedOccurrences,
  previousPeriod,
  validateRule,
  weekStart,
  weekdayOf,
  type RepeatRule,
} from "@/server/command-center/periods";

// Fixed clock: no test below reads the real time; "now" is always an explicit instant.
const daily: RepeatRule = { cadence: "daily", weekdays: [], monthDay: null };
const weekly = (weekdays: number[]): RepeatRule => ({
  cadence: "weekly",
  weekdays,
  monthDay: null,
});
const monthly = (monthDay: number | null): RepeatRule => ({
  cadence: "monthly",
  weekdays: [],
  monthDay,
});

describe("fixed-clock date boundaries (extra to periods.test.ts)", () => {
  it("chicagoDay agrees with a faked system clock", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-31T05:59:59Z")); // 23:59:59 Dec 30 Chicago
      expect(chicagoDay(new Date())).toBe("2026-12-30");
      vi.setSystemTime(new Date("2026-12-31T06:00:00Z"));
      expect(chicagoDay(new Date())).toBe("2026-12-31");
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts ISO strings as well as Dates", () => {
    expect(chicagoDay("2026-01-01T05:59:59Z")).toBe("2025-12-31");
  });

  it("year rollover for day, week and month periods", () => {
    expect(periodOf("day", "2026-12-31")).toEqual({
      kind: "day",
      start: "2026-12-31",
      endExclusive: "2027-01-01",
    });
    // 2026-12-31 is a Thursday; week is Mon Dec 28 to Sun Jan 3.
    expect(periodOf("week", "2026-12-31")).toEqual({
      kind: "week",
      start: "2026-12-28",
      endExclusive: "2027-01-04",
    });
    expect(periodOf("month", "2026-12-31")).toEqual({
      kind: "month",
      start: "2026-12-01",
      endExclusive: "2027-01-01",
    });
    expect(previousPeriod(periodOf("month", "2027-01-15")).start).toBe(
      "2026-12-01",
    );
  });

  it("weeks start Monday: Sunday belongs to the week that began six days earlier", () => {
    expect(weekdayOf("2026-12-27")).toBe(0);
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
  });

  it("leap years: Feb 2028 has 29 days, Feb 2026 has 28; addMonths crosses them", () => {
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(addMonths("2028-01-01", 1)).toBe("2028-02-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-02-28", 1)).toBe("2026-03-01");
    expect(monthStart("2026-02-17")).toBe("2026-02-01");
  });

  it("rejects malformed day strings", () => {
    for (const bad of ["", "2026-1-1", "26-01-01", "2026/01/01", "tomorrow"])
      expect(() => addDays(bad, 1)).toThrow("invalid_day");
  });
});

describe("occurrencesInPeriod boundaries", () => {
  it("monthly 31 uses the last day of short months, including leap February", () => {
    expect(
      occurrencesInPeriod(monthly(31), periodOf("month", "2026-02-10")),
    ).toEqual(["2026-02-28"]);
    expect(
      occurrencesInPeriod(monthly(31), periodOf("month", "2028-02-10")),
    ).toEqual(["2028-02-29"]);
    expect(
      occurrencesInPeriod(monthly(31), periodOf("month", "2026-04-10")),
    ).toEqual(["2026-04-30"]);
    expect(
      occurrencesInPeriod(monthly(30), periodOf("month", "2026-02-10")),
    ).toEqual(["2026-02-28"]);
    expect(
      occurrencesInPeriod(monthly(1), periodOf("month", "2026-12-10")),
    ).toEqual(["2026-12-01"]);
  });

  it("weekly with several weekdays returns them sorted Monday to Sunday, Sunday last", () => {
    expect(
      occurrencesInPeriod(weekly([0, 3, 1]), periodOf("week", "2026-12-24")),
    ).toEqual(["2026-12-21", "2026-12-23", "2026-12-27"]);
  });
});

describe("plannedOccurrences fixed-clock behaviour", () => {
  it("daily: makes today once, never backfills, never before the creation day", () => {
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-24",
        lastPeriodStart: null,
        today: "2026-12-24",
      }),
    ).toEqual({ periodStarts: ["2026-12-24"], dueDays: ["2026-12-24"] });
    // already filled today
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-24",
        today: "2026-12-24",
      }),
    ).toEqual({ periodStarts: [], dueDays: [] });
    // three missed days are not backfilled
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-20",
        today: "2026-12-24",
      }).dueDays,
    ).toEqual(["2026-12-24"]);
    // today before creation day (clock skew): nothing
    expect(
      plannedOccurrences({
        rule: daily,
        createdOn: "2026-12-25",
        lastPeriodStart: null,
        today: "2026-12-24",
      }),
    ).toEqual({ periodStarts: [], dueDays: [] });
  });

  it("weekly: a template made on Thursday does not invent that Monday", () => {
    const plan = plannedOccurrences({
      rule: weekly([1, 4]),
      createdOn: "2026-12-24",
      lastPeriodStart: null,
      today: "2026-12-24",
    });
    expect(plan.periodStarts).toEqual(["2026-12-21"]);
    expect(plan.dueDays).toEqual(["2026-12-24"]); // Thursday only, Monday Dec 21 is before creation
  });

  it("weekly: same-week second run makes nothing; the next Monday makes the new week", () => {
    const rule = weekly([1]);
    expect(
      plannedOccurrences({
        rule,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-21",
        today: "2026-12-27",
      }).dueDays,
    ).toEqual([]);
    expect(
      plannedOccurrences({
        rule,
        createdOn: "2026-12-01",
        lastPeriodStart: "2026-12-21",
        today: "2026-12-28",
      }).dueDays,
    ).toEqual(["2026-12-28"]);
  });

  it("weekly: Sunday 23:59 Chicago vs Monday 00:00 Chicago fall in different weeks", () => {
    const sunday = chicagoDay(new Date("2026-12-28T05:59:59Z")); // Sun Dec 27 Chicago
    const monday = chicagoDay(new Date("2026-12-28T06:00:00Z")); // Mon Dec 28 Chicago
    expect([sunday, monday]).toEqual(["2026-12-27", "2026-12-28"]);
    expect(periodOf("week", sunday).start).toBe("2026-12-21");
    expect(periodOf("week", monday).start).toBe("2026-12-28");
  });

  it("weekly: catches up missed weeks oldest first, capped at MAX_CATCH_UP_PERIODS", () => {
    const plan = plannedOccurrences({
      rule: weekly([1]),
      createdOn: "2025-01-01",
      lastPeriodStart: null,
      today: "2026-12-24",
    });
    expect(plan.periodStarts).toHaveLength(MAX_CATCH_UP_PERIODS);
    expect(plan.periodStarts[MAX_CATCH_UP_PERIODS - 1]).toBe("2026-12-21");
    expect([...plan.periodStarts].sort()).toEqual(plan.periodStarts);
  });

  it("monthly: 31st template crosses February and a year end", () => {
    const rule = monthly(31);
    const plan = plannedOccurrences({
      rule,
      createdOn: "2026-12-01",
      lastPeriodStart: "2026-12-01",
      today: "2027-02-15",
    });
    expect(plan.periodStarts).toEqual(["2027-01-01", "2027-02-01"]);
    expect(plan.dueDays).toEqual(["2027-01-31", "2027-02-28"]);
  });

  it("monthly: a due day before the creation day is skipped within the first month", () => {
    const plan = plannedOccurrences({
      rule: monthly(5),
      createdOn: "2026-12-10",
      lastPeriodStart: null,
      today: "2026-12-24",
    });
    expect(plan.periodStarts).toEqual(["2026-12-01"]);
    expect(plan.dueDays).toEqual([]); // Dec 5 is before Dec 10; the period is still marked filled
  });
});

describe("validateRule and cadence helpers", () => {
  it("flags bad rules", () => {
    expect(validateRule(weekly([]))).toMatch(/weekday/i);
    expect(validateRule(weekly([7]))).toMatch(/0 to 6/);
    expect(validateRule(weekly([1.5]))).toMatch(/0 to 6/);
    expect(validateRule(monthly(null))).toMatch(/1 to 31/);
    expect(validateRule(monthly(0))).toMatch(/1 to 31/);
    expect(validateRule(monthly(32))).toMatch(/1 to 31/);
    expect(validateRule(monthly(2.5))).toMatch(/1 to 31/);
  });
  it("passes good rules, and daily ignores weekday/monthDay junk", () => {
    expect(validateRule(daily)).toBeNull();
    expect(validateRule(weekly([0, 6]))).toBeNull();
    expect(validateRule(monthly(31))).toBeNull();
    expect(
      validateRule({ cadence: "daily", weekdays: [9], monthDay: 99 }),
    ).toBeNull();
  });
  it("maps cadence to period kind", () => {
    expect(
      ["daily", "weekly", "monthly"].map((c) => cadencePeriodKind(c as never)),
    ).toEqual(["day", "week", "month"]);
  });
});
