import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { PROBLEM_IDS, type ProblemId } from "@/server/problem-scan/catalog";
import type { PassiveFetcher } from "@/server/problem-scan/passive";
import type {
  Finding,
  Findings,
  ScanInput,
  Strength,
} from "@/server/problem-scan/types";

// Shared helpers for the KOS-109 offline tests. Everything here is synthetic. No file in this folder may
// reach the network: `forbidNetwork()` makes any unmocked fetch throw and fails the test that made it.

export const NOW = new Date("2026-12-25T12:00:00Z");

/** Call once at the top of a test file. Any real fetch attempt throws, and the test then fails. */
export function forbidNetwork() {
  let spy: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    spy = vi.spyOn(globalThis, "fetch").mockImplementation((async (
      url: unknown,
    ) => {
      throw new Error(`UNMOCKED NETWORK CALL: ${String(url)}`);
    }) as typeof fetch);
  });
  afterEach(() => {
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    expect(calls, "a test attempted an unmocked network call").toBe(0);
  });
}

const slowSite = () =>
  readFileSync("tests/fixtures/problem-scan/slow-site.html", "utf8").padEnd(
    500,
    " ",
  );

/** A fake fetcher. Pages not listed return 404. Records every URL it was asked for. */
export function fakeFetcher(pages: Record<string, string> = {}) {
  const urls: string[] = [];
  const fetcher: PassiveFetcher = async (url) => {
    urls.push(url);
    const hit = Object.entries(pages).find(([prefix]) =>
      url.startsWith(prefix),
    );
    return hit
      ? { status: 200, text: hit[1], finalUrl: url, error: null }
      : { status: 404, text: "", finalUrl: url, error: "http_404" };
  };
  return { fetcher, urls };
}

export const slowSitePages = (origin: string) => ({ [origin]: slowSite() });

export const lead = (over: Partial<ScanInput> = {}): ScanInput => ({
  name: "Synthetic Kitchens",
  website: "https://synthetic-kitchens.test",
  metro: "dfw",
  city: "Plano",
  state: "TX",
  category: "Kitchen remodeler",
  rating: 4.8,
  reviewCount: 120,
  phoneLineType: "mobile",
  ...over,
});

export const none: Finding = {
  found: "no",
  severity: 0,
  strength: "None",
  evidence: [],
  reason: "",
};
export const yes = (severity: 1 | 2 | 3, strength: Strength): Finding => ({
  found: "yes",
  severity,
  strength,
  evidence: [
    { url: "https://evidence.test/x", date: "2026-12-25", note: "synthetic" },
  ],
  reason: `synthetic ${strength}`,
});
export const findings = (over: Partial<Record<ProblemId, Finding>>): Findings =>
  Object.fromEntries(
    PROBLEM_IDS.map((id) => [id, over[id] ?? none]),
  ) as Findings;
