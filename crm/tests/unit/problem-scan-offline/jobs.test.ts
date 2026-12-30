import { describe, expect, it } from "vitest";
import {
  collectJobs,
  parseSearchResults,
  rolesIn,
  searchUrl,
} from "@/server/problem-scan/jobs";
import type { PassiveFetcher } from "@/server/problem-scan/passive";
import { fakeFetcher, forbidNetwork, NOW } from "./support";

forbidNetwork();

const input = {
  name: "Synthetic Kitchens",
  website: "https://sk.test",
  city: "Plano",
};
const searchHtml = (title: string, snippet = "") =>
  `<a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://jobs.test/p/1")}">${title}</a><a class="result__snippet">${snippet}</a>`;

describe("jobs.ts collector (P14 job postings), fake fetcher", () => {
  it("rolesIn finds office roles, deduplicated and sorted", () => {
    expect(
      rolesIn(
        "We need a Receptionist and an office manager. RECEPTIONIST again.",
      ),
    ).toEqual(["office manager", "receptionist"]);
    expect(rolesIn("roofers wanted")).toEqual([]);
  });

  it("own careers page with an office role: ok, evidence has url and date, search is not used", async () => {
    const { fetcher, urls } = fakeFetcher({
      "https://sk.test/careers": `<h1>Join us</h1><p>Now hiring: Office Manager</p>${" ".repeat(400)}`,
    });
    const r = await collectJobs(input, fetcher, { now: NOW });
    expect(r).toMatchObject({
      collector: "jobs",
      status: "ok",
      checkedAt: "2026-12-25",
    });
    expect(r.data.postings).toEqual([
      {
        source: "own careers page",
        url: "https://sk.test/careers",
        roles: ["office manager"],
      },
    ]);
    expect(r.evidence[0]).toMatchObject({
      url: "https://sk.test/careers",
      date: "2026-12-25",
    });
    expect(urls.some((u) => u.includes("duckduckgo"))).toBe(false);
  });

  it("falls back to a public web search, and ignores results that do not name the business", async () => {
    const { fetcher } = fakeFetcher({
      "https://html.duckduckgo.com/html/": `${searchHtml("Synthetic Kitchens is hiring a Receptionist")}${searchHtml("Other Co hiring Receptionist")}`,
    });
    const r = await collectJobs(input, fetcher, { now: NOW });
    expect(r.status).toBe("ok");
    expect(r.data.searched).toBe(true);
    expect(r.data.postings).toHaveLength(1);
    expect(r.data.postings[0]).toMatchObject({
      source: "public web search",
      url: "https://jobs.test/p/1",
    });
  });

  it('a blocked search is unknown, never "no jobs"', async () => {
    const { fetcher } = fakeFetcher({});
    const r = await collectJobs(input, fetcher, { now: NOW });
    expect(r.status).toBe("unknown");
    expect(r.data.postings).toEqual([]);
    expect(r.note).toBe("search unavailable; careers pages had none");
  });

  it("a readable search page with no matching posting is ok with an empty list", async () => {
    const { fetcher } = fakeFetcher({
      "https://html.duckduckgo.com/html/":
        '<a class="result__a" href="/x">Unrelated</a>',
    });
    const r = await collectJobs(input, fetcher, { now: NOW });
    expect(r).toMatchObject({
      status: "ok",
      note: "no office-role posting seen",
    });
    expect(r.data.postings).toEqual([]);
  });

  it("search:false never requests the search page", async () => {
    const { fetcher, urls } = fakeFetcher({});
    await collectJobs(input, fetcher, { search: false, now: NOW });
    expect(urls.some((u) => u.includes("duckduckgo"))).toBe(false);
  });

  it("no website and search off: unknown and nothing is requested", async () => {
    const { fetcher, urls } = fakeFetcher({});
    const r = await collectJobs({ name: "No Site Co", website: "" }, fetcher, {
      search: false,
      now: NOW,
    });
    expect(r).toMatchObject({
      status: "unknown",
      note: "no website and search unavailable",
    });
    expect(urls).toEqual([]);
  });

  it("challenge pages are not read as evidence, and a careers link on another domain is ignored", async () => {
    const seen: string[] = [];
    const fetcher: PassiveFetcher = async (url) => {
      seen.push(url);
      return {
        status: 200,
        text: "Just a moment... checking your browser. Office Manager",
        finalUrl: url,
        error: null,
      };
    };
    const r = await collectJobs(input, fetcher, {
      search: false,
      careersLinks: ["https://other-domain.test/careers"],
      now: NOW,
    });
    expect(r.data.postings).toEqual([]);
    expect(seen.some((u) => u.startsWith("https://other-domain.test"))).toBe(
      false,
    );
    expect(seen.length).toBeLessThanOrEqual(6);
  });

  it("searchUrl and parseSearchResults handle odd input", () => {
    expect(searchUrl('A "B"', "Plano")).toContain(
      encodeURIComponent('"A "B""'),
    );
    expect(parseSearchResults("", "x")).toEqual([]);
  });
});
