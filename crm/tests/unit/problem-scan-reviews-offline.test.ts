import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectAds } from "@/server/problem-scan/ads";
import { detect } from "@/server/problem-scan/detector";
import { collectGbp } from "@/server/problem-scan/gbp";
import type {
  PassiveFetcher,
  PassivePage,
} from "@/server/problem-scan/passive";
import {
  analyzeReviews,
  collectReviews,
  pickCompetitors,
} from "@/server/problem-scan/reviews";
import { runScan } from "@/server/problem-scan/run";
import { collectSearch, serviceTerm } from "@/server/problem-scan/search";
import {
  collectSize,
  normalize,
  sizeScore,
  yearsFromSite,
} from "@/server/problem-scan/size";
import type { CollectorResult, ScanInput } from "@/server/problem-scan/types";

// Offline tests for the review, ad, business-listing, search and size collectors (KOS-121).
// Synthetic data only. Any unmocked network call fails the test: fetch, node:net and node:tls are
// replaced by functions that throw, and every test checks they were never called.

const netCalls: string[] = [];
vi.mock("node:tls", async (orig) => {
  const m = await orig<typeof import("node:tls")>();
  return {
    ...m,
    connect: () => (
      netCalls.push("tls.connect"),
      Promise.reject(new Error("NET"))
    ),
  };
});
vi.mock("node:net", async (orig) => {
  const m = await orig<typeof import("node:net")>();
  return {
    ...m,
    connect: () => {
      netCalls.push("net.connect");
      throw new Error("NET");
    },
  };
});
const fetchSpy = vi.fn(() => {
  netCalls.push("fetch");
  throw new Error("unmocked network call");
});
beforeEach(() => {
  netCalls.length = 0;
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(netCalls, "no real network call may happen").toEqual([]);
  vi.unstubAllGlobals();
});

const NOW = new Date("2026-12-25T12:00:00Z");
const page = (text: string, url: string, status = 200): PassivePage => ({
  status,
  text,
  finalUrl: url,
  error: status === 200 ? null : `http_${status}`,
});
const siteOk = (jsonLd: Record<string, unknown> = {}, extra: object = {}) =>
  ({
    collector: "site",
    status: "ok",
    checkedAt: "2026-12-25",
    data: { jsonLd, ...extra },
    evidence: [
      { url: "https://synthetic.test/", date: "2026-12-25", note: "n" },
    ],
    note: "",
  }) as unknown as CollectorResult<never>;
const siteUnknown = {
  collector: "site",
  status: "unknown",
  checkedAt: "2026-12-25",
  data: {},
  evidence: [],
  note: "",
} as unknown as CollectorResult<never>;
const base: ScanInput = {
  name: "Synthetic Remodel Co",
  website: "https://synthetic.test",
  metro: "dfw",
  city: "Plano",
  state: "TX",
  category: "Kitchen",
  rating: null,
  reviewCount: null,
  phoneLineType: "mobile",
};

describe("reviews.ts offline", () => {
  it("no review data in the lead row is unknown, never a fabricated count", () => {
    const r = collectReviews(
      { name: "Ghost LLC", reviewCount: null, rating: null },
      [],
      NOW,
    );
    expect(r.status).toBe("unknown");
    expect(r.data).toEqual({});
    expect(r.evidence).toEqual([]);
  });
  it("a business with 0 reviews yields count 0, no competitor ratio, and no supplied-review signals", () => {
    const comps = [
      { name: "A", reviewCount: 100 },
      { name: "B", reviewCount: 200 },
      { name: "C", reviewCount: 300 },
    ];
    const r = collectReviews(
      { name: "Zero Reviews LLC", reviewCount: 0, rating: null },
      comps,
      NOW,
    );
    expect(r.status).toBe("ok");
    expect(r.data.reviewCount).toBe(0);
    expect(r.data.rating).toBeNull();
    expect(r.data.reviewsSupplied).toBe(0);
    expect(r.data.ratioToMedian).toBeUndefined();
    expect(r.data.pacePerMonth).toBeUndefined();
    expect(r.data.complaints).toBeUndefined();
    expect(r.note).toMatch(/not supplied/);
  });
  it("an empty supplied review list does not invent pace, replies or complaints", () => {
    expect(analyzeReviews([], NOW)).toEqual({ reviewsSupplied: 0 });
  });
  it("undated reviews leave dates and pace out, and unparsable dates are ignored", () => {
    const r = analyzeReviews(
      [
        { rating: 5, text: "fine" },
        { date: "not-a-date", rating: 2, text: "meh" },
      ],
      NOW,
    );
    expect(r.newestReviewDate).toBeUndefined();
    expect(r.pacePerMonth).toBeUndefined();
    expect(r.recentSampleSize).toBe(2);
    expect(r.lowReviews).toBe(1);
  });
  it("fewer than 3 competitors gives no median", () => {
    const r = collectReviews(
      { name: "X", reviewCount: 50, rating: 4.5 },
      [
        { name: "A", reviewCount: 10 },
        { name: "B", reviewCount: 0 },
      ],
      NOW,
    );
    expect(r.data.competitorCount).toBe(1);
    expect(r.data.competitorMedianReviews).toBeUndefined();
  });
  it("even-count median, and pickCompetitors prefers same city then closest count and excludes self", () => {
    const r = collectReviews(
      { name: "X", reviewCount: 100, rating: 4.5 },
      [
        { name: "A", reviewCount: 10 },
        { name: "B", reviewCount: 20 },
        { name: "C", reviewCount: 30 },
        { name: "D", reviewCount: 40 },
      ],
      NOW,
    );
    expect(r.data.competitorMedianReviews).toBe(25);
    expect(r.data.ratioToMedian).toBe(4);
    const picked = pickCompetitors(
      { name: "me", reviewCount: 50, city: "Plano" },
      [
        { name: "ME", reviewCount: 50, city: "Plano" },
        { name: "Far", reviewCount: 50, city: "Austin" },
        { name: "NearBig", reviewCount: 500, city: "Plano" },
        { name: "NearClose", reviewCount: 60, city: "plano" },
        { name: "Zero", reviewCount: 0, city: "Plano" },
      ],
    );
    expect(picked.map((p) => p.name)).toEqual(["NearClose", "NearBig", "Far"]);
  });
  it("owner reply does not remove a complaint, and detector treats missing rows as unknown", () => {
    const a = analyzeReviews(
      [
        {
          date: "2026-12-01",
          rating: 1,
          text: "They never called back",
          ownerReply: true,
        },
      ],
      NOW,
    );
    expect(a.complaints?.P2?.count).toBe(1);
    expect(a.unansweredLow).toBe(0);
    const r = collectReviews({ name: "X", reviewCount: 5, rating: 4 }, [], NOW);
    expect(detect({ reviews: r }).P6.found).toBe("unknown");
  });
  it("builds the evidence link without fetching it", () => {
    const r = collectReviews(
      { name: "A & B", city: "Plano", reviewCount: 3, rating: 5 },
      [],
      NOW,
    );
    expect(r.evidence[0].url).toContain("google.com/maps/search");
    expect(r.evidence[0].url).toContain(encodeURIComponent("A & B Plano"));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("ads.ts offline (stub)", () => {
  it("without hand-entered numbers it is unknown and empty", () => {
    const r = collectAds({ name: "X", ads: undefined }, NOW);
    expect(r).toMatchObject({ status: "unknown", data: {}, evidence: [] });
  });
  it("hand-entered zero ads is a real 0, kept as ok", () => {
    const r = collectAds(
      { name: "X Remodel", ads: { selfActiveAds: 0, competitors: [] } },
      NOW,
    );
    expect(r.status).toBe("ok");
    expect(r.data).toEqual({
      self: { activeAds: 0 },
      competitors: [],
      competitorsChecked: 0,
    });
  });
  it("detector P9 is unknown when the stub gave nothing", () => {
    expect(
      detect({ ads: collectAds({ name: "X", ads: undefined }, NOW) }).P9.found,
    ).toBe("unknown");
  });
});

describe("gbp.ts offline", () => {
  it("nothing supplied and no site schema is unknown, with no fabricated fields", () => {
    const r = collectGbp(
      { gbp: undefined, category: undefined },
      siteUnknown,
      NOW,
    );
    expect(r.status).toBe("unknown");
    expect(r.data).toEqual({});
  });
  it("photos 0 and hours false are kept as supplied (not treated as missing)", () => {
    const r = collectGbp(
      { gbp: { photos: 0, hours: false }, category: "Kitchen" },
      siteUnknown,
      NOW,
    );
    expect(r.status).toBe("ok");
    expect(r.data).toMatchObject({
      photos: 0,
      hours: false,
      primaryCategory: "Kitchen",
    });
  });
  it("a category alone does not make the listing visible", () => {
    expect(
      collectGbp({ gbp: undefined, category: "Kitchen" }, siteUnknown, NOW)
        .status,
    ).toBe("unknown");
  });
  it("reads hours and rating from site schema, supplied hours win", () => {
    const ld = {
      openingHours: "Mo-Fr 8-5",
      aggregateRating: { ratingValue: 4.9 },
    };
    const r = collectGbp(
      { gbp: undefined, category: undefined },
      siteOk(ld),
      NOW,
    );
    expect(r.data).toMatchObject({
      hours: "listed on site schema",
      siteSchemaRating: { ratingValue: 4.9 },
    });
    expect(r.evidence[0].note).toMatch(/schema/);
    const r2 = collectGbp(
      { gbp: { hours: true }, category: undefined },
      siteOk(ld),
      NOW,
    );
    expect(r2.data.hours).toBe(true);
  });
  it("ignores site schema when the site read was unknown", () => {
    const r = collectGbp(
      { gbp: undefined, category: undefined },
      { ...siteUnknown, data: { jsonLd: { openingHours: "x" } } } as never,
      NOW,
    );
    expect(r.data.hours).toBeUndefined();
  });
});

describe("search.ts offline", () => {
  const html = (ds: string[]) =>
    ds
      .map(
        (d) =>
          `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2F${d}%2F">${d}</a>`,
      )
      .join("");
  it("needs a website and a city; no fetch otherwise", async () => {
    const f = vi.fn<PassiveFetcher>();
    expect(
      (await collectSearch({ website: "https://x.test" }, f, NOW)).status,
    ).toBe("unknown");
    expect(
      (await collectSearch({ website: "", city: "Plano" }, f, NOW)).status,
    ).toBe("unknown");
    expect(f).not.toHaveBeenCalled();
  });
  it("a timeout (status 0) is unknown, with no position or count", async () => {
    const r = await collectSearch(
      { website: "https://x.test", city: "Plano" },
      async (u) => ({
        status: 0,
        text: "",
        finalUrl: u,
        error: "TimeoutError",
      }),
      NOW,
    );
    expect(r.status).toBe("unknown");
    expect(r.data).toEqual({ query: "home remodeler Plano" });
    expect(r.data).not.toHaveProperty("position");
    expect(r.evidence).toEqual([]);
  });
  it('a 200 page without results (challenge) is unknown, not "not found"', async () => {
    const r = await collectSearch(
      { website: "https://x.test", city: "Plano" },
      async (u) => page("<html>captcha</html>", u),
      NOW,
    );
    expect(r.status).toBe("unknown");
  });
  it("domain beyond the first 10 or absent gives position null and inTop10 false", async () => {
    const ds = Array.from({ length: 11 }, (_, i) => `d${i}.test`);
    const f: PassiveFetcher = async (u) => page(html([...ds, "mine.test"]), u);
    const r = await collectSearch(
      { website: "https://mine.test", city: "Plano", category: "roofing" },
      f,
      NOW,
    );
    expect(r.status).toBe("ok");
    expect(r.data).toMatchObject({
      position: null,
      inTop10: false,
      resultsSeen: 10,
      query: "roofer Plano",
    });
  });
  it("maps service terms and falls back", () => {
    expect(serviceTerm("Bathroom")).toBe("bathroom remodeler");
    expect(serviceTerm(undefined)).toBe("home remodeler");
  });
});

describe("size.ts offline", () => {
  it("no signals is unknown and every signal is listed missing (never 0)", () => {
    const r = collectSize(base, siteUnknown, NOW);
    expect(r.status).toBe("unknown");
    expect(r.data.signals).toEqual({});
    expect(r.data.missing).toHaveLength(6);
    expect(sizeScore({})).toEqual({ score: 0, used: [] });
  });
  it("an explicit 0 review count is a signal; null is not", () => {
    expect(
      collectSize({ ...base, reviewCount: 0 }, siteUnknown, NOW).data.signals,
    ).toEqual({ review_count: 0 });
    expect(normalize("review_count", null)).toBeNull();
    expect(normalize("review_count", 0)).toBe(0);
  });
  it("caps and clamps, and a negative value clamps to 0", () => {
    expect(normalize("locations", 99)).toBe(1);
    expect(normalize("permits", -5)).toBe(0);
    expect(normalize("review_count", 100000)).toBe(1);
  });
  it("hand-entered ads, registered year, staff, locations and permits carry a source", () => {
    const r = collectSize(
      {
        ...base,
        reviewCount: 10,
        ads: { selfActiveAds: 2, competitors: [] },
        registeredYear: 2016,
        linkedinStaff: 5,
        locations: 2,
        permits: 12,
      },
      siteUnknown,
      NOW,
    );
    expect(r.data.signals).toMatchObject({
      review_count: 10,
      active_meta_ads: 2,
      years_in_business: 10,
      linkedin_staff: 5,
      locations: 2,
      permits: 12,
    });
    expect(Object.keys(r.data.sources)).toHaveLength(6);
    expect(r.data.missing).toEqual([]);
  });
  it("a single copyright year says nothing about age; site claims give a source", () => {
    expect(
      yearsFromSite({ yearSignals: { copyrightYear: 2026 } } as never, 2026),
    ).toBeNull();
    expect(
      yearsFromSite({ jsonLd: { foundingDate: "2010-05-01" } } as never, 2026),
    ).toEqual({ years: 16, source: "site schema foundingDate" });
    expect(
      yearsFromSite({ jsonLd: { foundingDate: "1850" } } as never, 2026),
    ).toBeNull();
  });
});

describe("flags and network in the whole scan", () => {
  it("search:false makes no search lookup and no search signal; no real network use", async () => {
    const urls: string[] = [];
    const f: PassiveFetcher = async (u) => (urls.push(u), page("", u, 404));
    const out = await runScan(
      "off",
      { ...base, reviewCount: 0 },
      { fetcher: f, search: false, now: NOW },
    );
    expect(out.signals.search).toBeUndefined();
    expect(urls.some((u) => u.includes("duckduckgo"))).toBe(false);
    expect(out.signals.unlighthouse?.data).toMatchObject({ skipped: true });
    expect(out.signals.ads?.status).toBe("unknown");
    expect(out.signals.reviews?.data).toMatchObject({ reviewCount: 0 });
  });
  it("with search on, only the injected fetcher is used and a timeout leaves the search unknown", async () => {
    const urls: string[] = [];
    const f: PassiveFetcher = async (u) => (
      urls.push(u),
      { status: 0, text: "", finalUrl: u, error: "TimeoutError" }
    );
    const out = await runScan("on", base, { fetcher: f, now: NOW });
    expect(out.signals.search?.status).toBe("unknown");
    expect(urls.length).toBeGreaterThan(0);
    expect(out.signals.reviews?.status).toBe("unknown");
    expect(out.signals.ads?.status).toBe("unknown");
  });
  it("the guard stays armed: a real fetch throws", () => {
    expect(() => fetch("https://example.test")).toThrow(/unmocked/);
    netCalls.length = 0;
  });
});
