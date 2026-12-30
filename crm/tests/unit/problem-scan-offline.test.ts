import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseEnv } from "@/server/env";
import { buildCard, buildChecks, toDemoCard } from "@/server/problem-scan/card";
import { detect } from "@/server/problem-scan/detector";
import {
  collectPageSpeed,
  pageSpeedUrl,
  parsePageSpeed,
} from "@/server/problem-scan/pagespeed";
import {
  domainOf,
  isChallenge,
  normUrl,
  PAGESPEED_HOST,
  type PassiveFetcher,
  type PassivePage,
} from "@/server/problem-scan/passive";
import { runScan } from "@/server/problem-scan/run";
import { collectSite } from "@/server/problem-scan/site";
import { collectUnlighthouse } from "@/server/problem-scan/unlighthouse";
import type { ScanInput, Signals } from "@/server/problem-scan/types";

// Offline tests for the problem scan: synthetic HTML, fake fetchers, no network. Any unmocked network call
// fails the test (global fetch is replaced by a function that throws, and every fake fetcher records the
// URLs it was asked for so a test can assert the hosts).

const NOW = new Date("2026-12-25T12:00:00Z");
const SITE = "https://example.com";
const KEY = "TESTKEY1234567890";

// A page with a plain contact form only: no booking tool, no estimate link, no chat, no text option.
const NO_BOOKING_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Example Remodeling</title></head>
<body><h1>Example Remodeling</h1>
<p>Family owned kitchen and bath remodeling in Plano. Call us Monday to Friday.</p>
<form action="/contact-submit" method="post"><input name="name"><input name="email"><textarea name="message"></textarea>
<button type="submit">Send</button></form>
<p>${"Serving the metro area since 2004. ".repeat(20)}</p></body></html>`;

const BOOKING_HTML = NO_BOOKING_HTML.replace(
  "<form",
  '<a href="https://calendly.com/example/estimate">Book a free estimate</a><form',
);

const page = (text: string, url: string, status = 200): PassivePage => ({
  status,
  text,
  finalUrl: url,
  error: status === 200 ? null : `http_${status}`,
  headers: {},
  elapsedMs: 100,
});

/** Fake fetcher: serves the routes, answers 404 for the rest, and records every URL it was asked for. */
function fake(
  routes: Record<string, PassivePage | ((u: string) => PassivePage)>,
) {
  const urls: string[] = [];
  const f: PassiveFetcher = async (url) => {
    urls.push(url);
    const r =
      routes[url] ??
      routes[Object.keys(routes).find((k) => url.startsWith(k)) ?? ""];
    return typeof r === "function" ? r(url) : (r ?? page("", url, 404));
  };
  return { f, urls };
}

const input: ScanInput = {
  name: "Example Remodeling",
  website: SITE,
  metro: "dfw",
  city: "Plano",
  state: "TX",
  category: "Kitchen remodeler",
  rating: 4.7,
  reviewCount: 80,
  phoneLineType: "mobile",
};

let netCalls: string[];
beforeEach(() => {
  netCalls = [];
  vi.stubGlobal("fetch", (u: unknown) => {
    netCalls.push(String(u));
    throw new Error(`UNMOCKED NETWORK CALL: ${String(u)}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(netCalls).toEqual([]);
});

describe("synthetic site without a booking link", () => {
  it("collectSite + booking path: contact form only, no estimate or booking option", async () => {
    const { f } = fake({ [SITE]: page(NO_BOOKING_HTML, `${SITE}/`) });
    const site = await collectSite({ website: SITE }, f, NOW);
    expect(site.status).toBe("ok");
    const { bookingPath } = await import("@/server/problem-scan/site");
    const b = bookingPath(site);
    expect(b.data.path).toBe("contact_form_only");
    expect(b.data.signals).toEqual([]);
  });

  it("a booking link flips the path to estimate_or_booking", async () => {
    const { f } = fake({ [SITE]: page(BOOKING_HTML, `${SITE}/`) });
    const site = await collectSite({ website: SITE }, f, NOW);
    const { bookingPath } = await import("@/server/problem-scan/site");
    expect(bookingPath(site).data.path).toBe("estimate_or_booking");
  });

  it("runScan on the synthetic page yields a P7 card with evidence from example.com only", async () => {
    const { f, urls } = fake({
      [`${SITE}/`]: page(NO_BOOKING_HTML, `${SITE}/`),
      [SITE]: page(NO_BOOKING_HTML, `${SITE}/`),
    });
    const out = await runScan("offline-1", input, {
      fetcher: f,
      now: NOW,
      search: false,
    });
    // P7 (no way to book or ask for an estimate online) is found, not unknown.
    expect(out.findings.P7.found).toBe("yes");
    expect(out.findings.P7.evidence.length).toBeGreaterThan(0);
    for (const e of out.findings.P7.evidence)
      expect(e.url).toMatch(/^https:\/\/example\.com/);
    // The card names a problem, keeps its evidence and does not invent a dollar figure.
    expect(out.card.primary).not.toBeNull();
    expect(out.card.headline).toMatch(/^P\d+: /);
    expect(out.card.primary?.evidence.length).toBeGreaterThan(0);
    expect(out.card.estimateLine).toMatch(/not confirmed|estimate/i);
    expect(toDemoCard(out.card)).not.toBeNull();
    // Only example.com was asked for.
    for (const u of urls) expect(new URL(u).hostname).toBe("example.com");
  });

  it("the same page with a booking link does not find P7", async () => {
    const { f } = fake({
      [`${SITE}/`]: page(BOOKING_HTML, `${SITE}/`),
      [SITE]: page(BOOKING_HTML, `${SITE}/`),
    });
    const out = await runScan("offline-2", input, {
      fetcher: f,
      now: NOW,
      search: false,
    });
    expect(out.findings.P7.found).not.toBe("yes");
  });

  it('an unreadable homepage (404 or bot challenge) is unknown, never "no form"', async () => {
    for (const p of [
      page("", `${SITE}/`, 404),
      page(
        "<html><title>Just a moment...</title>cf-chl</html>".padEnd(400, " "),
        `${SITE}/`,
      ),
    ]) {
      const { f } = fake({ [`${SITE}/`]: p, [SITE]: p });
      const out = await runScan("offline-3", input, {
        fetcher: f,
        now: NOW,
        search: false,
      });
      expect(out.signals.site?.status).toBe("unknown");
      expect(out.findings.P7.found).toBe("unknown");
      expect(out.findings.P7.severity).toBe(0);
    }
  });
});

describe("PageSpeed provider errors never become a score", () => {
  const run = async (
    res: PassivePage | null,
    key: string | undefined = KEY,
  ) => {
    const { f, urls } = fake(
      res ? { [`https://${PAGESPEED_HOST}/`]: res } : {},
    );
    const r = await collectPageSpeed({ website: SITE }, f, key, NOW);
    return { r, urls };
  };
  const u = `https://${PAGESPEED_HOST}/`;

  it.each([
    ["500 server error", page("boom", u, 500), "unknown", /500/],
    ["429 quota", page("quota", u, 429), "unknown", /429.*quota/],
    ["403 bad key", page('{"error":{}}', u, 403), "unknown", /403/],
    [
      "network failure (status 0)",
      { ...page("", u, 0), error: "TimeoutError" },
      "unknown",
      /0/,
    ],
    [
      "garbage body",
      page("<html>not json</html>", u, 200),
      "error",
      /unreadable/,
    ],
    [
      "no lighthouse result",
      page("{}", u, 200),
      "unknown",
      /no performance score/,
    ],
    [
      "score is null",
      page(
        JSON.stringify({
          lighthouseResult: { categories: { performance: { score: null } } },
        }),
        u,
      ),
      "unknown",
      /no performance score/,
    ],
  ])("%s -> %s, no fabricated score", async (_n, res, status, note) => {
    const { r } = await run(res);
    expect(r.status).toBe(status);
    expect(r.note).toMatch(note);
    expect(r.evidence).toEqual([]);
    expect(
      (r.data as { performance?: number | null }).performance ?? null,
    ).toBeNull();
  });

  it("a good response is parsed to a rounded score", async () => {
    const body = JSON.stringify({
      lighthouseResult: {
        categories: { performance: { score: 0.48 } },
        audits: { "largest-contentful-paint": { numericValue: 5500 } },
        fetchTime: "2026-12-25T10:00:00Z",
      },
    });
    const { r } = await run(page(body, u));
    expect(r.status).toBe("ok");
    expect(r.data).toMatchObject({ performance: 48, lcpS: 5.5 });
    expect(r.evidence[0].url).toContain("pagespeed.web.dev");
  });

  it("a failed PageSpeed response leaves the detector P8 unknown and the card with no score", async () => {
    const { f } = fake({
      [`${SITE}/`]: page(NO_BOOKING_HTML, `${SITE}/`),
      [SITE]: page(NO_BOOKING_HTML, `${SITE}/`),
      [`https://${PAGESPEED_HOST}/`]: page("boom", u, 500),
    });
    const out = await runScan("offline-4", input, {
      fetcher: f,
      pageSpeedKey: KEY,
      now: NOW,
      search: false,
    });
    expect(out.signals.pagespeed?.status).toBe("unknown");
    expect(out.card.facts.pagespeedMobile).toBeNull();
    expect(out.card.facts.lcpSeconds).toBeNull();
    const ps = out.card.checks.find((c) => c.key === "pagespeed");
    expect(ps?.status).toBe("unknown");
    expect(ps?.lines.join(" ")).not.toMatch(/score \d+\/100/);
  });

  it("parsePageSpeed tolerates an empty payload", () => {
    expect(parsePageSpeed({})).toMatchObject({
      performance: null,
      lcpS: null,
      field: null,
    });
  });

  it("pageSpeedUrl is a GET URL on the Google host for mobile and normalizes a bare domain", () => {
    const url = new URL(pageSpeedUrl("example.com", "K"));
    expect(url.hostname).toBe(PAGESPEED_HOST);
    expect(url.searchParams.get("url")).toBe("https://example.com");
    expect(url.searchParams.get("strategy")).toBe("mobile");
  });
});

describe("detector with missing data", () => {
  it("no signals at all: every problem is unknown with severity 0", () => {
    const f = detect({} as Signals);
    for (const x of Object.values(f)) {
      expect(x.found).toBe("unknown");
      expect(x.severity).toBe(0);
      expect(x.strength).toBe("None");
    }
  });
  it('a collector that errored is not read as "no"', () => {
    const s: Signals = {
      site: {
        collector: "site",
        status: "error",
        checkedAt: "2026-12-25",
        data: {},
        evidence: [],
        note: "x",
      },
      pagespeed: {
        collector: "pagespeed",
        status: "unknown",
        checkedAt: "2026-12-25",
        data: {},
        evidence: [],
        note: "x",
      },
    };
    const f = detect(s);
    expect(f.P7.found).toBe("unknown");
    expect(f.P8.found).toBe("unknown");
  });
});

describe("card with no findings", () => {
  it("buildCard with empty signals has no primary problem and no fabricated numbers", () => {
    const findings = detect({} as Signals);
    const card = buildCard({
      scanId: "x",
      input,
      signals: {},
      findings,
      fitScore: 0,
      fitReasons: [],
      sizeScore: 0,
      now: NOW,
    });
    expect(card.primary).toBeNull();
    expect(card.estimate).toBeNull();
    expect(card.facts.pagespeedMobile).toBeNull();
    expect(card.unknownProblems.length).toBe(14);
    expect(buildChecks({})).toEqual([]);
    expect(toDemoCard(card)).toBeNull();
  });
});

describe("flags off: scan features stay disabled", () => {
  const env = {
    DATABASE_URL: "postgres://u:p@localhost/db",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "http://localhost:3000",
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL_AUTH: "postgres://u:p@localhost/db",
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };
  it("env defaults: problem scan, unlighthouse and outbound are all off", () => {
    const e = parseEnv({ ...env, PROVIDER_MODE: "stub" });
    expect(e.PROBLEM_SCAN_ENABLED).toBe(false);
    expect(e.PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED).toBe(false);
    expect(e.OUTBOUND_ENABLED).toBe(false);
    expect(e.GOOGLE_PAGESPEED_API_KEY).toBeUndefined();
  });
  it("unlighthouse disabled: the runner is never called and the result is skipped", async () => {
    const runner = vi.fn();
    const r = await collectUnlighthouse(
      { website: SITE },
      { enabled: false, runner },
      NOW,
    );
    expect(runner).not.toHaveBeenCalled();
    expect(r.status).toBe("unknown");
    expect(r.data).toMatchObject({ skipped: true });
  });
  it("unlighthouse omitted from runScan deps is skipped and no Chrome is started", async () => {
    const { f } = fake({ [`${SITE}/`]: page(NO_BOOKING_HTML, `${SITE}/`) });
    const out = await runScan("offline-5", input, {
      fetcher: f,
      now: NOW,
      search: false,
    });
    expect(out.signals.unlighthouse?.data).toMatchObject({ skipped: true });
  });
  it("no PageSpeed key: the PageSpeed host is never requested", async () => {
    const { f, urls } = fake({
      [`${SITE}/`]: page(NO_BOOKING_HTML, `${SITE}/`),
    });
    const out = await runScan("offline-6", input, {
      fetcher: f,
      now: NOW,
      search: false,
    });
    expect(urls.some((x) => x.includes(PAGESPEED_HOST))).toBe(false);
    expect(out.signals.pagespeed?.data).toMatchObject({ skipped: true });
    expect(out.signals.pagespeed?.note).toMatch(/GOOGLE_PAGESPEED_API_KEY/);
  });
  it("search:false skips web search lookups (no search host requested)", async () => {
    const { f, urls } = fake({
      [`${SITE}/`]: page(NO_BOOKING_HTML, `${SITE}/`),
    });
    await runScan("offline-7", input, { fetcher: f, now: NOW, search: false });
    expect(urls.every((u) => new URL(u).hostname === "example.com")).toBe(true);
  });
});

describe("passive helpers", () => {
  it("normUrl, domainOf", () => {
    expect(normUrl(" example.com ")).toBe("https://example.com");
    expect(normUrl("")).toBe("");
    expect(domainOf("https://www.Example.com/x")).toBe("example.com");
    expect(domainOf("http://")).toBe("");
  });
  it("isChallenge flags non-200, tiny pages and challenge markers; passes a real page", () => {
    expect(isChallenge(null)).toBe(true);
    expect(isChallenge(page(NO_BOOKING_HTML, SITE, 503))).toBe(true);
    expect(isChallenge(page("<html>tiny</html>", SITE))).toBe(true);
    expect(isChallenge(page("captcha ".padEnd(400, "x"), SITE))).toBe(true);
    expect(isChallenge(page(NO_BOOKING_HTML, SITE))).toBe(false);
  });
});

describe("the unmocked-network guard works", () => {
  it("a direct fetch throws, and the guard records the call", async () => {
    await expect(
      Promise.resolve().then(() => fetch("https://example.com")),
    ).rejects.toThrow(/UNMOCKED NETWORK CALL/);
    expect(netCalls).toEqual(["https://example.com"]);
    netCalls = []; // consumed on purpose so the afterEach check passes
  });
});
