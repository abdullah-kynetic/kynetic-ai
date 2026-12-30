import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, CLIENT, VA, blockNetwork, fakeTx } from "./helpers/fakes";

const h = vi.hoisted(() => ({
  on: true,
  tx: undefined as unknown,
  overview: [] as unknown[],
  overviewThrows: false,
}));
vi.mock("@/server/env", () => ({
  getEnv: () => ({ COMMAND_CENTER_ENABLED: h.on }),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({ fake: "db" }) }));
vi.mock("@/server/agency", () => ({
  inAgency: async (_c: unknown, fn: (tx: unknown, t: string) => unknown) =>
    fn(h.tx, "00000000-0000-4000-8000-0000000000d4"),
}));
vi.mock("@/server/admin/overview", () => ({
  listAdminTenantOverview: async () => {
    if (h.overviewThrows) throw new Error("synthetic failure");
    return h.overview;
  },
}));
vi.mock("@/server/admin/client-lifecycle", () => ({
  listClientLifecycle: async () => new Map(),
  defaultLifecycleStage: ({ status }: { status: string }) =>
    status === "active" ? "live" : "building",
}));

import {
  computeKeyNumbers,
  loadKeyNumbers,
  PERIOD_KINDS,
} from "@/server/command-center/key-numbers";

const NOW = new Date("2026-12-24T16:00:00Z");
const empty = {
  now: NOW,
  leads: [],
  calls: [],
  meetings: [],
  won: [],
  billed: [],
  activeClients: null,
};
const by = (n: ReturnType<typeof computeKeyNumbers>, k: string) =>
  n.find((x) => x.key === k)!;

let fetchSpy: ReturnType<typeof blockNetwork>;
beforeEach(() => {
  Object.assign(h, { on: true, overview: [], overviewThrows: false });
  fetchSpy = blockNetwork();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("computeKeyNumbers with no data", () => {
  it("counts are 0 (a real count of nothing) with change 0; no figure is NaN or negative", () => {
    const nums = computeKeyNumbers(empty);
    expect(nums.map((n) => n.key)).toEqual([
      "leadsAdded",
      "callsMade",
      "meetingsBooked",
      "dealsWon",
      "activeClients",
      "retainersBilled",
      "retainersCollected",
    ]);
    for (const key of [
      "leadsAdded",
      "callsMade",
      "meetingsBooked",
      "dealsWon",
      "retainersBilled",
    ])
      for (const k of PERIOD_KINDS)
        expect(by(nums, key).periods[k]).toEqual({
          value: 0,
          previous: 0,
          change: 0,
        });
  });

  it('active clients unreadable (null) is "No data": null everywhere, never 0', () => {
    for (const k of PERIOD_KINDS)
      expect(by(computeKeyNumbers(empty), "activeClients").periods[k]).toEqual({
        value: null,
        previous: null,
        change: null,
      });
  });

  it("active clients of 0 is a real zero with no change figure (no daily history)", () => {
    const p = by(
      computeKeyNumbers({ ...empty, activeClients: 0 }),
      "activeClients",
    ).periods;
    for (const k of PERIOD_KINDS)
      expect(p[k]).toEqual({ value: 0, previous: null, change: null });
  });

  it("retainers collected is always No data, even with billed invoices", () => {
    const nums = computeKeyNumbers({
      ...empty,
      billed: [{ at: "2026-12-24T15:00:00Z", cents: 150_000 }],
    });
    for (const k of PERIOD_KINDS)
      expect(by(nums, "retainersCollected").periods[k]).toEqual({
        value: null,
        previous: null,
        change: null,
      });
    expect(by(nums, "retainersBilled").periods.day.value).toBe(150_000);
  });

  it("does not mutate or choke on a future-dated event; it counts in no current period", () => {
    const nums = computeKeyNumbers({
      ...empty,
      leads: ["2027-06-01T12:00:00Z"],
    });
    for (const k of PERIOD_KINDS)
      expect(by(nums, "leadsAdded").periods[k].value).toBe(0);
  });

  it("dealsWon uses the signed date as given (a plain day), and sums cents exactly", () => {
    const nums = computeKeyNumbers({
      ...empty,
      won: ["2026-12-24", "2026-12-01", "2026-11-30"],
      billed: [
        { at: "2026-12-24T15:00:00Z", cents: 100_001 },
        { at: "2026-12-23T15:00:00Z", cents: 2 },
      ],
    });
    expect(by(nums, "dealsWon").periods.day.value).toBe(1);
    expect(by(nums, "dealsWon").periods.month).toEqual({
      value: 2,
      previous: 1,
      change: 1,
    });
    expect(by(nums, "retainersBilled").periods.week.value).toBe(100_003);
  });

  it("every figure carries a non-empty source line", () => {
    for (const n of computeKeyNumbers(empty))
      expect(n.source.length).toBeGreaterThan(10);
  });
});

describe("loadKeyNumbers access", () => {
  const emptyReads = () => fakeTx([[], [], [], [], []]).tx;

  it("loads for an admin with synthetic empty tables: counts 0, active clients 0", async () => {
    h.tx = emptyReads();
    const nums = await loadKeyNumbers(ADMIN, { now: NOW });
    expect(by(nums, "leadsAdded").periods.day.value).toBe(0);
    expect(by(nums, "activeClients").periods.day.value).toBe(0);
  });

  it("counts only Live/At risk clients, leaving out the agency tenant and demo slugs", async () => {
    h.overview = [
      {
        tenantId: "00000000-0000-4000-8000-0000000000d4",
        slug: "agency",
        status: "active",
        healthTone: "ok",
      },
      {
        tenantId: "t-live",
        slug: "real-client",
        status: "active",
        healthTone: "ok",
      },
      {
        tenantId: "t-build",
        slug: "building-client",
        status: "trial",
        healthTone: "ok",
      },
    ];
    h.tx = emptyReads();
    expect(
      by(await loadKeyNumbers(ADMIN, { now: NOW }), "activeClients").periods.day
        .value,
    ).toBe(1);
  });

  it("reports active clients as No data (null) when the overview cannot be read", async () => {
    h.overviewThrows = true;
    h.tx = emptyReads();
    expect(
      by(await loadKeyNumbers(ADMIN, { now: NOW }), "activeClients").periods.day
        .value,
    ).toBeNull();
  });

  it.each([
    ["VA", VA],
    ["client user", CLIENT],
  ])("refuses a %s with FORBIDDEN before reading", async (_n, caller) => {
    const { tx, calls } = fakeTx([[]]);
    h.tx = tx;
    await expect(loadKeyNumbers(caller, { now: NOW })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(calls).toEqual([]);
  });

  it("is NOT_FOUND with the flag off", async () => {
    h.on = false;
    await expect(loadKeyNumbers(ADMIN, { now: NOW })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
