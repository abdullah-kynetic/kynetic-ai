import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/jobs", () => ({
  enqueue: vi.fn(),
  registerWorker: vi.fn(),
  scheduleRecurring: vi.fn(),
}));

import * as barrel from "@/server/schedules";
import * as calendar from "@/server/schedules/calendar";
import * as fanout from "@/server/schedules/fanout";

describe("schedules barrel (index.ts)", () => {
  it("re-exports every calendar helper by identity", () => {
    for (const name of [
      "addUtcDays",
      "DEFAULT_REPORT_DAY",
      "MAX_REPORT_DAY",
      "MIN_REPORT_DAY",
      "parseReportDay",
      "previousMonthStart",
      "previousWeekRange",
      "safeTimeZone",
      "utcDay",
      "zonedClock",
      "zonedDate",
      "zonedMonthStart",
    ] as const) {
      expect(barrel[name], name).toBe(calendar[name]);
    }
  });

  it("re-exports every fanout symbol by identity", () => {
    for (const name of [
      "METRICS_FANOUT_CRON",
      "REPORT_FANOUT_CRON",
      "USAGE_FANOUT_CRON",
      "WEEKLY_EMAIL_FANOUT_CRON",
      "listRetentionTenants",
      "listScheduledTenants",
      "readReportSchedule",
      "registerScheduleWorkers",
      "runMetricsFanout",
      "runReportFanout",
      "runUsageFanout",
      "runWeeklyEmailFanout",
      "scheduleTenantJobs",
    ] as const) {
      expect(barrel[name], name).toBe(fanout[name]);
    }
  });

  it("exposes distinct hourly cron offsets so fanouts do not collide", () => {
    const crons = [
      barrel.METRICS_FANOUT_CRON,
      barrel.REPORT_FANOUT_CRON,
      barrel.USAGE_FANOUT_CRON,
      barrel.WEEKLY_EMAIL_FANOUT_CRON,
    ];
    expect(new Set(crons).size).toBe(4);
    for (const cron of crons) expect(cron).toMatch(/^\d{1,2} \* \* \* \*$/);
  });
});
