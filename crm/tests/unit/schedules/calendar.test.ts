import { describe, expect, it } from "vitest";
import {
  addUtcDays,
  DEFAULT_REPORT_DAY,
  MAX_REPORT_DAY,
  MIN_REPORT_DAY,
  parseReportDay,
  previousMonthStart,
  previousWeekRange,
  safeTimeZone,
  utcDay,
  zonedClock,
  zonedDate,
  zonedMonthStart,
} from "@/server/schedules/calendar";

describe("parseReportDay", () => {
  it("accepts integers 1 to 28 as numbers or numeric strings", () => {
    expect(parseReportDay(1)).toBe(1);
    expect(parseReportDay(28)).toBe(28);
    expect(parseReportDay("15")).toBe(15);
  });

  it("falls back to the default for anything else", () => {
    for (const bad of [
      0,
      29,
      31,
      -1,
      1.5,
      "",
      "abc",
      null,
      undefined,
      NaN,
      {},
      [],
      true,
    ]) {
      expect(parseReportDay(bad)).toBe(DEFAULT_REPORT_DAY);
    }
    expect(MIN_REPORT_DAY).toBe(1);
    expect(MAX_REPORT_DAY).toBe(28);
  });
});

describe("safeTimeZone", () => {
  it("keeps valid zones and falls back to UTC for invalid ones", () => {
    expect(safeTimeZone("America/Chicago")).toBe("America/Chicago");
    expect(safeTimeZone("Not/AZone")).toBe("UTC");
    expect(safeTimeZone("")).toBe("UTC");
  });
});

describe("zonedDate and zonedClock (fake clock via explicit now)", () => {
  it("reads the local date in the tenant zone, not UTC", () => {
    const now = new Date("2026-11-05T03:30:00Z");
    expect(zonedDate(now, "UTC")).toEqual({ year: 2026, month: 11, day: 5 });
    expect(zonedDate(now, "America/Los_Angeles")).toEqual({
      year: 2026,
      month: 11,
      day: 4,
    });
    expect(zonedDate(now, "Pacific/Auckland")).toEqual({
      year: 2026,
      month: 11,
      day: 5,
    });
  });

  it("treats an invalid zone as UTC", () => {
    const now = new Date("2026-11-05T03:30:00Z");
    expect(zonedDate(now, "Bogus/Zone")).toEqual(zonedDate(now, "UTC"));
  });

  it("reports hour 0 to 23 and weekday 1 (Mon) to 7 (Sun)", () => {
    // 2026-11-02 is a Monday; 2026-11-08 is a Sunday.
    expect(zonedClock(new Date("2026-11-02T00:00:00Z"), "UTC")).toMatchObject({
      hour: 0,
      weekday: 1,
    });
    expect(zonedClock(new Date("2026-11-08T23:59:00Z"), "UTC")).toMatchObject({
      hour: 23,
      weekday: 7,
    });
  });

  it("shifts weekday across the date line", () => {
    const now = new Date("2026-11-02T03:00:00Z"); // Monday 03:00 UTC
    expect(zonedClock(now, "UTC").weekday).toBe(1);
    expect(zonedClock(now, "America/Chicago").weekday).toBe(7); // Sunday evening
  });

  it("follows daylight saving changes", () => {
    // US DST ended 2026-11-01 at 07:00 UTC for Chicago (02:00 CDT -> 01:00 CST); 01:xx repeats.
    expect(
      zonedClock(new Date("2026-11-01T05:30:00Z"), "America/Chicago").hour,
    ).toBe(0);
    expect(
      zonedClock(new Date("2026-11-01T06:30:00Z"), "America/Chicago").hour,
    ).toBe(1);
    expect(
      zonedClock(new Date("2026-11-01T07:30:00Z"), "America/Chicago").hour,
    ).toBe(1);
    expect(
      zonedClock(new Date("2026-11-01T08:30:00Z"), "America/Chicago").hour,
    ).toBe(2);
  });
});

describe("zonedMonthStart", () => {
  it("returns the UTC instant of local midnight on the first", () => {
    expect(
      zonedMonthStart(new Date("2026-11-15T12:00:00Z"), "UTC").toISOString(),
    ).toBe("2026-11-01T00:00:00.000Z");
    // Chicago is CDT (-5) on Nov 1 at 00:00 local.
    expect(
      zonedMonthStart(
        new Date("2026-11-15T12:00:00Z"),
        "America/Chicago",
      ).toISOString(),
    ).toBe("2026-11-01T05:00:00.000Z");
    // Auckland is +13 in November.
    expect(
      zonedMonthStart(
        new Date("2026-11-15T12:00:00Z"),
        "Pacific/Auckland",
      ).toISOString(),
    ).toBe("2026-10-31T11:00:00.000Z");
  });

  it("uses the local month when UTC is already next month", () => {
    // Dec 1 02:00 UTC is still Nov 30 in Los Angeles, so the local month is November.
    expect(
      zonedMonthStart(
        new Date("2026-12-01T02:00:00Z"),
        "America/Los_Angeles",
      ).toISOString(),
    ).toBe("2026-11-01T07:00:00.000Z");
  });
});

describe("previousWeekRange", () => {
  it("returns last Monday through Sunday", () => {
    expect(previousWeekRange(new Date("2026-11-02T12:00:00Z"), "UTC")).toEqual({
      from: "2026-10-26",
      to: "2026-11-01",
    });
    // A Sunday belongs to the week that started the Monday before it.
    expect(previousWeekRange(new Date("2026-11-08T12:00:00Z"), "UTC")).toEqual({
      from: "2026-10-26",
      to: "2026-11-01",
    });
  });

  it("uses the tenant-local date", () => {
    // Monday 03:00 UTC is still Sunday in Chicago, so the previous week is one week earlier.
    expect(
      previousWeekRange(new Date("2026-11-02T03:00:00Z"), "America/Chicago"),
    ).toEqual({
      from: "2026-10-19",
      to: "2026-10-25",
    });
  });

  it("crosses a year boundary", () => {
    expect(previousWeekRange(new Date("2027-01-04T12:00:00Z"), "UTC")).toEqual({
      from: "2026-12-28",
      to: "2027-01-03",
    });
  });
});

describe("previousMonthStart, utcDay, addUtcDays", () => {
  it("returns the first of the previous month, wrapping the year", () => {
    expect(previousMonthStart(2026, 11)).toBe("2026-10-01");
    expect(previousMonthStart(2026, 1)).toBe("2025-12-01");
    expect(previousMonthStart(2026, 3)).toBe("2026-02-01");
  });

  it("formats UTC days and adds days across month and leap boundaries", () => {
    expect(utcDay(new Date("2026-11-05T23:59:59Z"))).toBe("2026-11-05");
    expect(utcDay(addUtcDays(new Date("2026-03-01T10:00:00Z"), -1))).toBe(
      "2026-02-28",
    );
    expect(utcDay(addUtcDays(new Date("2028-03-01T10:00:00Z"), -1))).toBe(
      "2028-02-29",
    );
    expect(utcDay(addUtcDays(new Date("2026-12-31T10:00:00Z"), 1))).toBe(
      "2027-01-01",
    );
  });
});
