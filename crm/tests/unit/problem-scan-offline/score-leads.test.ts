import { describe, expect, it } from "vitest";
import { buildCard, demoPrefill, toDemoCard } from "@/server/problem-scan/card";
import { NO_PROVABLE } from "@/server/problem-scan/catalog";
import { inputsFromCsv, parseAddress } from "@/server/problem-scan/leads";
import { runScan } from "@/server/problem-scan/run";
import {
  batchOf,
  fitGateReasons,
  fitScore,
  hardExclusion,
  mainAndSecond,
  rankMetro,
  type ScoredBusiness,
} from "@/server/problem-scan/score";
import {
  fakeFetcher,
  findings,
  forbidNetwork,
  lead,
  NOW,
  slowSitePages,
  yes,
} from "./support";

forbidNetwork();

describe("score.ts: business with no reviews (synthetic, fake fetcher)", () => {
  it("scores the slow site as the main problem and opens a demo-generator prefill", async () => {
    const { fetcher, urls } = fakeFetcher(
      slowSitePages("https://zero-reviews.test"),
    );
    const out = await runScan(
      "4f1d2c3b-5a6e-4f70-8a9b-0c1d2e3f4a5b",
      lead({
        name: "Zero Review Kitchens",
        website: "https://zero-reviews.test",
        rating: null,
        reviewCount: 0,
      }),
      { fetcher, search: false, now: NOW },
    );
    // Expected values observed from the current scoring code and pinned here (severity 3 x Strong 1.0 x fix 2).
    expect(out.card.primary).toMatchObject({
      id: "P8",
      strength: "Strong",
      score: 6,
    });
    expect(out.card.second?.id).toBe("P7");
    expect(out.card.businessScore).toBe(6.5); // 6 + 0.25 x 2
    // Fails the fit gate for lack of reviews and rating.
    expect(out.fitPassed).toBe(false);
    expect(out.fitReasons).toEqual(["review_count < 15", "rating < 4.2"]);
    // Hand-off into the demo generator.
    const prefill = demoPrefill(out.card);
    expect(prefill).toMatchObject({
      name: "Zero Review Kitchens",
      website: "https://zero-reviews.test",
      metro: "dfw",
      mainProblem: "P8",
      systemName: "Room Remodel Preview Site",
    });
    expect(prefill!.href.startsWith("/admin/demo-generator?")).toBe(true);
    expect(
      new URL(prefill!.href, "https://x.test").searchParams.get("scan"),
    ).toBe(out.card.scanId);
    expect(toDemoCard(out.card)).not.toBeNull();
    expect(urls.every((u) => u.startsWith("https://zero-reviews.test"))).toBe(
      true,
    );
  });

  it("no findings at all: nothing provable, no prefill, no demo card", () => {
    const f = findings({});
    const ms = mainAndSecond(f);
    expect(ms).toMatchObject({
      main: null,
      second: null,
      demoEligible: false,
      businessScore: 0,
    });
    const card = buildCard({
      scanId: "s",
      input: lead({ reviewCount: 0, rating: null }),
      signals: {},
      findings: f,
      fitScore: 0,
      fitReasons: [],
      sizeScore: 0,
      now: NOW,
    });
    expect(demoPrefill(card)).toBeNull();
    expect(toDemoCard(card)).toBeNull();
  });
});

describe("score.ts: ranking and gates", () => {
  const biz = (
    id: string,
    name: string,
    fit: number,
    over: Parameters<typeof findings>[0],
  ) =>
    ({
      id,
      name,
      fitPassed: true,
      fitScore: fit,
      findings: findings(over),
      sizeSignals: { reviews: 100 },
    }) as unknown as ScoredBusiness;

  it("ranks only eligible businesses, batches by 5, lists the rest unranked", () => {
    const entries: ScoredBusiness[] = [
      biz("a", "Alpha", 80, { P8: yes(3, "Strong") }),
      biz("b", "Bravo", 70, { P1: yes(3, "Medium") }),
      biz("c", "Charlie", 60, { P1: yes(3, "Weak") }),
      { ...biz("d", "Delta", 90, { P8: yes(3, "Strong") }), fitPassed: false },
    ];
    const rows = rankMetro(entries);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId.a.rank).not.toBeNull();
    expect(byId.b.rank).not.toBeNull();
    expect(byId.c).toMatchObject({
      rank: null,
      demoEligible: false,
      mainProblem: NO_PROVABLE,
    });
    expect(byId.d).toMatchObject({ rank: null, demoEligible: false });
    expect(batchOf(1)).toBe(1);
    expect(batchOf(5)).toBe(1);
    expect(batchOf(6)).toBe(2);
  });

  it("keeps only the top FIT_KEEP by fit score", () => {
    const entries = [
      biz("a", "Alpha", 90, { P8: yes(3, "Strong") }),
      biz("b", "Bravo", 10, { P8: yes(3, "Strong") }),
    ];
    const rows = rankMetro(entries, 1);
    expect(rows.find((r) => r.id === "a")!.rank).toBe(1);
    expect(rows.find((r) => r.id === "b")).toMatchObject({
      rank: null,
      demoEligible: false,
    });
  });

  it("hard exclusions: FL, OK, AM-1 Roofing", () => {
    expect(hardExclusion({ name: "X", state: "fl", address: "" })).toMatch(
      /FL/,
    );
    expect(
      hardExclusion({
        name: "X",
        state: "TX",
        address: "1 A St, Tulsa, OK 74103",
      }),
    ).toMatch(/FL or OK/);
    expect(
      hardExclusion({ name: "AM-1 Roofing", state: "TX", address: "" }),
    ).toMatch(/AM-1/);
    expect(
      hardExclusion({ name: "Fine Co", state: "TX", address: "" }),
    ).toBeNull();
  });

  it("fit gate and fit score on synthetic rows", () => {
    expect(fitGateReasons(lead(), "dfw")).toEqual([]);
    expect(fitGateReasons(lead({ website: "" }), "dfw")).toContain(
      "no website",
    );
    expect(fitGateReasons(lead({ reviewCount: 700 }), "dfw")).toContain(
      "over 600 reviews (likely chain or large)",
    );
    expect(fitGateReasons(lead({ metro: "atl" }), "dfw")).toContain(
      "metro mismatch",
    );
    expect(fitGateReasons(lead({ name: "Home Depot Pros" }), "dfw")).toContain(
      "chain or franchise name",
    );
    // 25 (150 < n? no: 25..150 = 20) + 20 kitchen + 15 rating 4.8 + 15 mobile + 20 Plano
    expect(fitScore(lead())).toBe(20 + 20 + 15 + 15 + 20);
    expect(
      fitScore(
        lead({
          reviewCount: 0,
          rating: null,
          phoneLineType: "",
          city: "Nowhere",
        }),
      ),
    ).toBe(0 + 20 + 0 + 0 + 0);
  });
});

describe("leads.ts", () => {
  it("maps aliased CSV columns and parses the address", () => {
    const csv = [
      "business_name,site,market,full_address,main_category,reviews,stars,line_type",
      '"Synthetic Baths","https://sb.test",dfw,"12 Main St, Plano, TX 75023",Bathroom remodeler,"1,200",4.6,Mobile',
      ",https://nameless.test,dfw,,,,,",
    ].join("\n");
    const rows = inputsFromCsv(csv, "fallback");
    expect(rows).toHaveLength(1); // a row with no name is dropped
    expect(rows[0]).toMatchObject({
      name: "Synthetic Baths",
      website: "https://sb.test",
      metro: "dfw",
      city: "Plano",
      state: "TX",
      reviewCount: 1200,
      rating: 4.6,
      phoneLineType: "mobile",
    });
  });

  it("uses the default metro, and returns empty city and state for unreadable addresses", () => {
    const [r] = inputsFromCsv(
      "name,website\nSynthetic Co,https://s.test",
      "dfw",
    );
    expect(r.metro).toBe("dfw");
    expect(r.reviewCount).toBeNull();
    expect(parseAddress("somewhere")).toEqual({ city: "", state: "" });
    expect(parseAddress("1 A St, Dallas, ZZ 75001")).toEqual({
      city: "",
      state: "",
    });
    expect(parseAddress("1 A St, Dallas, TX 75001, USA")).toEqual({
      city: "Dallas",
      state: "TX",
    });
  });
});
