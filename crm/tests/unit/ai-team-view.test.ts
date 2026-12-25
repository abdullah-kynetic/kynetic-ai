import { describe, expect, it } from "vitest";
import { envSchema } from "@/server/env";
import {
  buildDemoView,
  DEMO_EMPLOYEES,
  FOUNDER_REV_SHARE_PERCENT,
  revShareCents,
  sortLog,
  totalActions,
} from "@/server/ai-team/demo";

describe("Managed AI Team view", () => {
  it("flag defaults off", () => {
    expect(envSchema.shape.MANAGED_AI_TEAM_VIEW_ENABLED.parse(undefined)).toBe(
      false,
    );
  });
  it("rev-share is 25% of recovered revenue, in whole cents", () => {
    expect(FOUNDER_REV_SHARE_PERCENT).toBe(25);
    expect(revShareCents(18_600_00)).toBe(4_650_00);
    expect(revShareCents(101)).toBe(25);
  });
  it("rev-share is zero for no or bad revenue", () => {
    expect(revShareCents(0)).toBe(0);
    expect(revShareCents(-5)).toBe(0);
    expect(revShareCents(Number.NaN)).toBe(0);
  });
  it("roster keeps Speed to Lead and Missed Call Text Back separate", () => {
    const names = DEMO_EMPLOYEES.map((e) => e.name);
    expect(names).toContain("Speed to Lead");
    expect(names).toContain("Missed Call Text Back");
  });
  it("every employee has a valid last-upgraded date", () => {
    for (const e of DEMO_EMPLOYEES)
      expect(Number.isNaN(Date.parse(e.lastUpgraded))).toBe(false);
  });
  it("counts actions only for working employees", () => {
    const view = buildDemoView();
    const paused = view.employees.filter((e) => e.status === "paused");
    expect(paused.length).toBeGreaterThan(0);
    expect(totalActions(view.employees)).toBe(
      view.employees
        .filter((e) => e.status === "working")
        .reduce((s, e) => s + e.actionsThisWeek, 0),
    );
  });
  it("log is newest first", () => {
    const log = sortLog([
      { weekOf: "2026-11-30", employee: "a", change: "", result: "" },
      { weekOf: "2026-12-21", employee: "b", change: "", result: "" },
    ]);
    expect(log[0].weekOf).toBe("2026-12-21");
    const weeks = buildDemoView().log.map((l) => l.weekOf);
    expect(weeks).toEqual([...weeks].sort().reverse());
  });
  it("view rev-share matches the outcome revenue", () => {
    const v = buildDemoView();
    expect(v.revShareCents).toBe(
      revShareCents(v.outcomes.recoveredRevenueCents),
    );
  });
});
