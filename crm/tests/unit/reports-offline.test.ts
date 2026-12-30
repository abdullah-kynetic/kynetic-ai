import { describe, expect, it } from "vitest";
import { reportContentSchema } from "@/server/reports/content";
import { reportPeriodSchema } from "@/server/reports/schema";
import {
  clientEmailAllowed,
  weeklyEmailCopy,
} from "@/server/reports/weekly-email";

// KOS-154: pure, offline checks. No database, no network.
describe("report content schema", () => {
  const base = {
    periodStart: "2026-10-01",
    sections: {
      performance: {
        data: {
          leads: 0,
          calls: 0,
          booked: 0,
          bookingRate: null,
          speedToLeadMinutes: null,
        },
      },
      revenue: { data: { revenueCents: 0 } },
    },
  };

  it("accepts a report with missing metrics (null rate, no optional sections)", () => {
    expect(
      reportContentSchema.parse(base).sections.performance.data.bookingRate,
    ).toBeNull();
  });

  it("rejects negative, non-finite and missing numeric metrics", () => {
    const bad = (leads: unknown) =>
      reportContentSchema.safeParse({
        ...base,
        sections: {
          ...base.sections,
          performance: { data: { ...base.sections.performance.data, leads } },
        },
      }).success;
    expect(bad(-1)).toBe(false);
    expect(bad(Number.POSITIVE_INFINITY)).toBe(false);
    expect(bad(undefined)).toBe(false);
    expect(bad("3")).toBe(false);
  });

  it("rejects a period that is not the first of a month", () => {
    expect(reportPeriodSchema.safeParse("2026-10-15").success).toBe(false);
    expect(reportPeriodSchema.safeParse("not-a-date").success).toBe(false);
    expect(reportPeriodSchema.safeParse("2026-10-01").success).toBe(true);
  });

  it("keeps hostile text as inert data (stored strings are not rewritten)", () => {
    const hostile = "<script>alert(1)</script>";
    const out = reportContentSchema.parse({
      ...base,
      sections: { ...base.sections, guarantee: { data: { result: hostile } } },
    });
    expect(out.sections.guarantee?.data.result).toBe(hostile);
  });
});

describe("client email gating", () => {
  it("requires both the environment flag and the tenant flag", () => {
    expect(clientEmailAllowed(false, false)).toBe(false);
    expect(clientEmailAllowed(true, false)).toBe(false);
    expect(clientEmailAllowed(false, true)).toBe(false);
    expect(clientEmailAllowed(true, true)).toBe(true);
  });
});

describe("weekly email copy", () => {
  const input = {
    leads: 0,
    calls: 0,
    contactsReached: 0,
    revenueCents: 0,
    portalUrl: "https://p.example.test/dashboard",
  };
  it("uses singular and plural correctly and handles zeros", () => {
    expect(weeklyEmailCopy({ ...input, estimatesBooked: 1 }).subject).toBe(
      "Alex booked 1 estimate for you last week",
    );
    expect(weeklyEmailCopy({ ...input, estimatesBooked: 0 }).subject).toBe(
      "Alex booked 0 estimates for you last week",
    );
    expect(weeklyEmailCopy({ ...input, estimatesBooked: 3 }).text).toContain(
      "Open your portal: https://p.example.test/dashboard",
    );
  });
});
