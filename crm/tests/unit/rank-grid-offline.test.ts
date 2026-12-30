import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DataForSeoRankGridProvider,
  getPaidRankGridProvider,
  getRankGridProvider,
  StubRankGridProvider,
  type RankGridProvider,
  type RankLookup,
} from "@/server/adapters/rank-grid";
import { AppError } from "@/server/errors";
import { resetEnvCacheForTests } from "@/server/env";
import { generateGrid } from "@/server/rank-grid/grid";
import { runPaidRankGrid } from "@/server/rank-grid";
import {
  computeRankGridStats,
  rankBand,
  type RankPoint,
} from "@/server/rank-grid/stats";

// KOS-96: extra offline checks for the rank grid and GBP checklist. Synthetic data only, fake adapters,
// no database, no network. Complements tests/unit/rank-grid.test.ts.
const CENTER = { lat: 33.0, lng: -96.0 }; // synthetic, not a real business location
const BASE_ENV = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://u:p@localhost:5432/x",
  DATABASE_URL_AUTH: "postgres://u:p@localhost:5432/x",
  BETTER_AUTH_SECRET: "unit-only-secret-not-real-000000000000",
  APP_ENCRYPTION_KEY: "unit-only-encryption-key-not-real",
};
const setEnv = (extra: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries({ ...BASE_ENV, ...extra }))
    vi.stubEnv(k, v);
  resetEnvCacheForTests();
};
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetEnvCacheForTests();
});

const lookup = (over: Partial<RankLookup> = {}): RankLookup => ({
  keyword: "kitchen remodeling",
  businessName: "Synthetic Remodeling",
  point: CENTER,
  center: CENTER,
  depth: 20,
  ...over,
});

/** Same per-point mapping the paid run uses: a null rank is "not found", an error stops the point. */
async function runGrid(
  provider: RankGridProvider,
  points: { lat: number; lng: number }[],
) {
  const out: RankPoint[] = [];
  for (const p of points) {
    try {
      const { rank } = await provider.checkPoint(lookup({ point: p }));
      out.push(
        rank == null
          ? { rank: null, status: "not_found" }
          : { rank, status: "ranked" },
      );
    } catch {
      out.push({ rank: null, status: "incomplete" });
    }
  }
  return out;
}

describe("synthetic 3x3 grid summary", () => {
  const grid = generateGrid({
    shape: "square",
    pointCount: 9,
    radiusMiles: 2,
    center: CENTER,
  });
  // rows: 1 1 1 / 3 3 3 / not found x3
  const script = [1, 1, 1, 3, 3, 3, null, null, null];
  const scripted = (): RankGridProvider => {
    let i = 0;
    return {
      name: "fake",
      paid: false,
      checkPoint: async () => ({ rank: script[i++] ?? null }),
    };
  };

  it("ranks 1, 3 and not found give the expected summary", async () => {
    const points = await runGrid(scripted(), grid);
    expect(grid).toHaveLength(9);
    expect(points.map((p) => p.rank)).toEqual(script);
    const s = computeRankGridStats(points);
    expect(s).toEqual({
      total: 9,
      checked: 9,
      found: 6,
      notFound: 3,
      incomplete: 0,
      averageRank: 2,
      top3Percent: 66.7,
      top10Percent: 66.7,
    });
    expect(points.map(rankBand)).toEqual([
      "top3",
      "top3",
      "top3",
      "top3",
      "top3",
      "top3",
      "none",
      "none",
      "none",
    ]);
  });

  it("a mixed grid with 7, 12 and a missing value counts bands and ignores unchecked spots", () => {
    const s = computeRankGridStats([
      { rank: 1, status: "ranked" },
      { rank: 7, status: "ranked" },
      { rank: 12, status: "ranked" },
      { rank: null, status: "not_found" },
      { rank: null, status: "incomplete" },
    ]);
    expect(s).toMatchObject({
      total: 5,
      checked: 4,
      found: 3,
      notFound: 1,
      incomplete: 1,
    });
    expect(s.averageRank).toBeCloseTo(6.7, 1);
    expect(s.top3Percent).toBe(25);
    expect(s.top10Percent).toBe(50);
  });

  it("an empty grid gives zeros and no average", () => {
    expect(computeRankGridStats([])).toMatchObject({
      total: 0,
      checked: 0,
      averageRank: null,
      top3Percent: 0,
      top10Percent: 0,
    });
  });

  it("a ranked point with a null rank is not counted as found", () => {
    const s = computeRankGridStats([{ rank: null, status: "ranked" }]);
    expect(s.found).toBe(0);
    expect(s.averageRank).toBeNull();
    expect(rankBand({ rank: null, status: "ranked" })).toBe("none");
  });
});

describe("adapter errors never become a fake rank", () => {
  const make = (fetchImpl: unknown) =>
    new DataForSeoRankGridProvider(
      { login: "l", password: "p" },
      fetchImpl as never,
    );
  const okBody = (body: unknown) =>
    vi.fn(async () => ({ ok: true, status: 200, json: async () => body }));

  const bad: [string, unknown][] = [
    [
      "http 500",
      vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })),
    ],
    [
      "http 429",
      vi.fn(async () => ({ ok: false, status: 429, json: async () => ({}) })),
    ],
    [
      "task status 40000",
      okBody({ tasks: [{ status_code: 40000, result: null }] }),
    ],
    ["no tasks", okBody({ tasks: [] })],
    ["empty body", okBody({})],
    [
      "network failure",
      vi.fn(async () => {
        throw new Error("socket hang up");
      }),
    ],
    [
      "unreadable json",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error("bad json");
        },
      })),
    ],
  ];
  for (const [name, f] of bad)
    it(`${name} rejects`, async () => {
      await expect(make(f).checkPoint(lookup())).rejects.toBeDefined();
    });

  it("http errors surface as PROVIDER_ERROR", async () => {
    await expect(make(bad[0]![1]).checkPoint(lookup())).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(make(bad[0]![1]).checkPoint(lookup())).rejects.toMatchObject({
      code: "PROVIDER_ERROR",
    });
  });

  it("a failing point becomes incomplete, never a rank or not found", async () => {
    const failing = make(bad[0]![1]);
    const points = await runGrid(failing, [CENTER, CENTER, CENTER]);
    expect(
      points.every((p) => p.status === "incomplete" && p.rank === null),
    ).toBe(true);
    const s = computeRankGridStats(points);
    expect(s).toMatchObject({
      found: 0,
      notFound: 0,
      incomplete: 3,
      checked: 0,
      averageRank: null,
    });
  });

  it("a good answer with no match is a real not-found (null), distinct from an error", async () => {
    const p = make(
      okBody({ tasks: [{ status_code: 20000, result: [{ items: [] }] }] }),
    );
    expect(await p.checkPoint(lookup())).toEqual({ rank: null });
  });

  it("skips items with a missing, zero or non-numeric rank instead of inventing one", async () => {
    const p = make(
      okBody({
        tasks: [
          {
            status_code: 20000,
            result: [
              {
                items: [
                  { title: "Synthetic Remodeling", rank_group: 0 },
                  { title: "Synthetic Remodeling", rank_group: "3" },
                  { title: "Synthetic Remodeling" },
                ],
              },
            ],
          },
        ],
      }),
    );
    expect(await p.checkPoint(lookup())).toEqual({ rank: null });
  });

  it("sends one request per point to the DataForSEO host only, with the keyword and depth", async () => {
    const f = okBody({
      tasks: [{ status_code: 20000, result: [{ items: [] }] }],
    });
    await make(f).checkPoint(lookup({ depth: 10 }));
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(new URL(url).host).toBe("api.dataforseo.com");
    expect(JSON.parse(init.body)[0]).toMatchObject({
      keyword: "kitchen remodeling",
      depth: 10,
    });
  });
});

describe("default stub mode makes no paid or live call", () => {
  it("with PROVIDER_MODE=stub, the provider is the free stub and a full grid never calls fetch", async () => {
    setEnv({ PROVIDER_MODE: "stub", OUTBOUND_ENABLED: "false" });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const provider = getRankGridProvider();
    expect(provider).toBeInstanceOf(StubRankGridProvider);
    expect(provider.paid).toBe(false);
    const grid = generateGrid({
      shape: "hex",
      pointCount: 37,
      radiusMiles: 5,
      center: CENTER,
    });
    const points = await runGrid(provider, grid);
    expect(points).toHaveLength(37);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with PROVIDER_MODE unset the env default is live, so the free provider fails closed and nothing is fetched", () => {
    setEnv();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(() => getRankGridProvider()).toThrowError(
      /No live free rank provider/,
    );
    expect(() => getPaidRankGridProvider()).toThrowError(/switched off/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the paid provider cannot be built in stub mode, even with credentials and the flag set", () => {
    setEnv({
      PROVIDER_MODE: "stub",
      RANK_GRID_PAID_PROVIDER_ENABLED: "true",
      RANK_GRID_DATAFORSEO_LOGIN: "fake",
      RANK_GRID_DATAFORSEO_PASSWORD: "fake",
    });
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(() => getPaidRankGridProvider()).toThrowError(/PROVIDER_MODE=live/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("runPaidRankGrid refuses before using any provider or database when paid is off", async () => {
    setEnv();
    const checkPoint = vi.fn();
    const provider: RankGridProvider = { name: "spy", paid: true, checkPoint };
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const ctx = { tenantId: "t", userId: "u", role: "admin" as const };
    const actor = {
      userId: "u",
      kyneticRole: "admin",
      membership: null,
    } as never;
    await expect(
      runPaidRankGrid(ctx, actor, {} as never, { provider }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(checkPoint).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("tenant and admin access checks (offline)", () => {
  const input = {} as never;
  const spy = () =>
    ({
      name: "spy",
      paid: true,
      checkPoint: vi.fn(),
    }) satisfies RankGridProvider;
  const cases: [string, unknown, unknown][] = [
    [
      "owner role",
      { tenantId: "t", userId: "u", role: "owner" },
      { userId: "u", kyneticRole: null, membership: null },
    ],
    [
      "va",
      { tenantId: "t", userId: "u", role: "admin" },
      { userId: "u", kyneticRole: "va", membership: null },
    ],
    [
      "actor/ctx user mismatch",
      { tenantId: "t", userId: "other", role: "admin" },
      { userId: "u", kyneticRole: "admin", membership: null },
    ],
    [
      "read-only (view-as)",
      { tenantId: "t", userId: "u", role: "admin", readOnly: true },
      { userId: "u", kyneticRole: "admin", membership: null },
    ],
  ];
  for (const [name, ctx, actor] of cases)
    it(`runPaidRankGrid refuses: ${name}`, async () => {
      const p = spy();
      await expect(
        runPaidRankGrid(ctx as never, actor as never, input, { provider: p }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(p.checkPoint).not.toHaveBeenCalled();
    });

  it("the admin actions and page check the admin role, and block view-as writes", () => {
    const dir = "src/app/admin/clients/[tenantId]/rank-grid";
    const actions = readFileSync(join(dir, "actions.ts"), "utf8");
    const page = readFileSync(join(dir, "page.tsx"), "utf8");
    expect(actions).toMatch(/access\.role !== 'admin'/);
    expect(actions).toMatch(/isViewingAs/);
    expect(page).toMatch(/access\.role !== 'admin'\) forbidden\(\)/);
    // every exported action goes through caller(), which does the check
    const exported = actions.match(/export async function \w+/g) ?? [];
    expect(exported.length).toBe(6);
    expect((actions.match(/await caller\(tenantId\)/g) ?? []).length).toBe(
      exported.length,
    );
  });

  it("every service write takes tenant context and filters or scopes by tenant id", () => {
    const src = readFileSync("src/server/rank-grid/index.ts", "utf8");
    expect(src).toMatch(/withTenant\(ctx/);
    expect(src).toMatch(/eq\(gbpChecklistItems\.tenantId, ctx\.tenantId\)/);
    expect(src).toMatch(/eq\(rankGridSettings\.tenantId, ctx\.tenantId\)/);
  });
});
