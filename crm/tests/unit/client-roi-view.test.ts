import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ClientRoiView } from "@/components/admin/client-roi-view";
import { ESTIMATE_LINE, type ClientRoi } from "@/server/agency/client-roi";

// SPEC-PR-20. Synthetic data only.
const scenario = (lift: number) => ({
  liftSixMonthCents: lift,
  costSixMonthCents: 1_000_000,
  multiple: lift / 1_000_000,
  paybackMonths: 2.5,
});
const roi: Extract<ClientRoi, { linked: true }> = {
  linked: true,
  auditVersion: 3,
  estimateLine: ESTIMATE_LINE,
  flag: null,
  scaleBps: 10000,
  totals: { setupCents: 400_000, monthlyCents: 100_000 },
  scenarios: {
    conservative: scenario(10_000_000),
    expected: scenario(15_000_000),
    optimistic: scenario(20_000_000),
  },
  systems: [
    {
      key: "quote_followup",
      name: "Quote follow-up",
      phase: 1,
      paused: false,
      line: {
        setupCents: 200_000,
        monthlyCents: 40_000,
        valueSixMonthCents: 5_000_000,
        hasValueModel: true,
      },
    },
    {
      key: "custom_thing",
      name: "Custom thing",
      phase: 3,
      paused: false,
      line: null,
    },
  ],
};
const html = (r: ClientRoi) =>
  renderToStaticMarkup(createElement(ClientRoiView, { roi: r }));
const count = (s: string, sub: string) => s.split(sub).length - 1;

describe("S1-20 ROI view", () => {
  it("SPEC-PR-20-A7 the exact estimate line is the one Abdullah wrote", () => {
    expect(ESTIMATE_LINE).toBe(
      "Estimates only, based on your audit numbers and industry benchmarks. Not a guarantee. Results vary.",
    );
  });

  it("SPEC-PR-20-A8 the estimate line renders under every number block", () => {
    const out = html(roi);
    // totals, three scenarios and the per-system table: five blocks of numbers
    expect(count(out, ESTIMATE_LINE)).toBe(5);
  });

  it("SPEC-PR-20-A9 shows three scenarios, per-system lines and payback months", () => {
    const out = html(roi);
    for (const w of [
      "Conservative",
      "Expected",
      "Optimistic",
      "Quote follow-up",
      "2.5 months",
    ])
      expect(out).toContain(w);
    expect(out).toContain("$2,000");
  });

  it("SPEC-PR-20-A10 accessible structure: captioned table, scoped headers, labelled sections", () => {
    const out = html(roi);
    expect(out).toContain("<caption");
    expect(count(out, 'scope="col"')).toBeGreaterThanOrEqual(4);
    expect(count(out, "aria-labelledby=")).toBeGreaterThanOrEqual(3);
    expect(out).not.toMatch(/<img/);
  });

  it("SPEC-PR-20-A11 an unpriced system says so; a not linked client shows no numbers or estimate claim", () => {
    expect(html(roi)).toContain("No value model");
    const empty = html({ linked: false });
    expect(empty).toContain("No audit linked");
    expect(empty).not.toMatch(/\$\d/);
  });

  it("SPEC-PR-20-A12 the owner flag is shown when prices fall below the floor after the ten-times check", () => {
    expect(
      html({ ...roi, flag: { reason: "below_floor_after_ten_x_check" } }),
    ).toContain("Below the price floor");
  });
});
