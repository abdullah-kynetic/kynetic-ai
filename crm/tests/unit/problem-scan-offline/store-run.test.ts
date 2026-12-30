import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { problemScans } from "@/server/db/schema";
import { demoPrefill } from "@/server/problem-scan/card";
import {
  fakeFetcher,
  forbidNetwork,
  lead,
  NOW,
  slowSitePages,
} from "./support";

// Fake storage: an in-memory stand-in for the `problem_scans` table and a Tx that understands exactly the
// drizzle calls store.ts makes. The drizzle operators are replaced with plain predicates so the fake can run
// them. A fake job queue honours singletonKey like pg-boss. No database, no network.

type Row = Record<string, unknown>;
const KEY_BY_DBNAME = Object.fromEntries(
  Object.entries(problemScans as unknown as Record<string, { name?: string }>)
    .filter(([, c]) => c && typeof c === "object" && "name" in c)
    .map(([k, c]) => [c.name!, k]),
);
const keyOf = (col: { name: string }) => KEY_BY_DBNAME[col.name];

const h = vi.hoisted(() => ({
  state: {
    rows: [] as Row[],
    jobs: [] as { queue: string; data: unknown; singletonKey?: string }[],
    role: "admin" as string,
    flag: true,
    clock: 0,
    seq: 0,
  },
}));

vi.mock("drizzle-orm", async (orig) => ({
  ...(await orig<typeof import("drizzle-orm")>()),
  eq: (col: { name: string }, v: unknown) => (r: Row) => r[keyOf(col)] === v,
  and:
    (...ps: ((r: Row) => boolean)[]) =>
    (r: Row) =>
      ps.every((p) => !p || p(r)),
  desc: (col: { name: string }) => ({ desc: keyOf(col) }),
  sql:
    (_s: TemplateStringsArray, col: { name: string }, v: unknown) => (r: Row) =>
      r[keyOf(col)] !== v,
}));
vi.mock("@/server/env", () => ({
  getEnv: () => ({
    PROBLEM_SCAN_ENABLED: h.state.flag,
    GOOGLE_PAGESPEED_API_KEY: undefined,
  }),
}));
vi.mock("@/server/jobs", () => ({
  enqueue: async (
    queue: string,
    data: unknown,
    opts: { tx?: unknown; singletonKey?: string },
  ) => {
    if (
      opts.singletonKey &&
      h.state.jobs.some((j) => j.singletonKey === opts.singletonKey)
    )
      return null;
    h.state.jobs.push({ queue, data, singletonKey: opts.singletonKey });
    return `job-${h.state.jobs.length}`;
  },
}));
const passiveGetSpy = vi.hoisted(() => vi.fn());
vi.mock("@/server/problem-scan/passive", async (orig) => ({
  ...(await orig<typeof import("@/server/problem-scan/passive")>()),
  passiveGet: passiveGetSpy,
}));

function makeTx() {
  const { state } = h;
  // Row-level security stand-in: only staff roles (admin, va) and the system role see or write rows.
  const allowed = () => ["admin", "va", "system"].includes(state.role);
  const visible = () => (allowed() ? state.rows : []);
  const tx = {
    insert: () => ({
      values: (v: Row) => ({
        returning: async () => {
          if (!allowed())
            throw new Error("RLS: new row violates row-level security policy");
          state.seq += 1;
          state.clock += 1000;
          const stamp = new Date(NOW.getTime() + state.clock).toISOString();
          const row: Row = {
            id: `00000000-0000-4000-8000-${String(state.seq).padStart(12, "0")}`,
            websiteUrl: "",
            city: "",
            state: "",
            category: "",
            reviewCount: null,
            rating: null,
            phoneLineType: "",
            source: "manual",
            prospectId: null,
            input: {},
            status: "queued",
            error: null,
            signals: {},
            findings: {},
            fitPassed: false,
            fitReasons: [],
            fitScore: 0,
            sizeSignals: {},
            mainProblem: null,
            secondProblem: null,
            businessScore: 0,
            card: {},
            createdBy: null,
            scannedAt: null,
            createdAt: stamp,
            updatedAt: stamp,
            ...v,
          };
          state.rows.push(row);
          return [{ ...row }];
        },
      }),
    }),
    select: (proj?: Record<string, { name: string }>) => ({
      from: () => {
        let preds: ((r: Row) => boolean)[] = [];
        let order: { desc: string } | null = null;
        let max = Infinity;
        const q = {
          where: (p?: (r: Row) => boolean) => ((preds = p ? [p] : []), q),
          orderBy: (o: { desc: string }) => ((order = o), q),
          limit: (n: number) => ((max = n), q),
          then: (res: (v: Row[]) => unknown, rej?: (e: unknown) => unknown) => {
            let out = visible().filter((r) => preds.every((p) => p(r)));
            if (order) {
              const k = order.desc;
              out = out.toSorted((a, b) =>
                String(a[k]) < String(b[k]) ? 1 : -1,
              );
            }
            out = out
              .slice(0, max)
              .map((r) =>
                proj
                  ? Object.fromEntries(
                      Object.entries(proj).map(([alias, c]) => [
                        alias,
                        r[keyOf(c)],
                      ]),
                    )
                  : { ...r },
              );
            return Promise.resolve(out).then(res, rej);
          },
        };
        return q;
      },
    }),
    update: () => ({
      set: (patch: Row) => ({
        where: (p: (r: Row) => boolean) => {
          const hit = visible().filter(p);
          hit.forEach((r) => Object.assign(r, patch));
          const p2 = Promise.resolve(undefined);
          return Object.assign(p2, {
            returning: async () => hit.map((r) => ({ ...r })),
          });
        },
      }),
    }),
  };
  return tx;
}

// withSystem: one transaction. A throw rolls the rows back, like Postgres does.
vi.mock("@/server/tenancy/withSystem", () => ({
  withSystem: async (fn: (tx: unknown) => Promise<unknown>) => {
    const before = structuredClone(h.state.rows);
    const prev = h.state.role;
    h.state.role = "system";
    try {
      return await fn(makeTx());
    } catch (e) {
      h.state.rows = before;
      throw e;
    } finally {
      h.state.role = prev;
    }
  },
}));

const store = await import("@/server/problem-scan/store");
const tx = () => makeTx() as unknown as Parameters<typeof store.createScan>[0];
const { fetcher: okFetcher, urls } = fakeFetcher(
  slowSitePages("https://synthetic-kitchens.test"),
);

forbidNetwork();
beforeEach(() => {
  Object.assign(h.state, {
    rows: [],
    jobs: [],
    role: "admin",
    flag: true,
    clock: 0,
    seq: 0,
  });
  urls.length = 0;
  passiveGetSpy.mockReset();
});

describe("store.ts createScan / getScan / listScans", () => {
  it("stores a queued row, normalises metro and state, keeps extras in `input`", async () => {
    const row = await store.createScan(
      tx(),
      lead({
        metro: " DFW ",
        state: "tx",
        ads: { selfActiveAds: 0, competitors: [] },
      }),
      { source: "lead_row", createdBy: "user-1" },
    );
    expect(row).toMatchObject({
      status: "queued",
      metro: "dfw",
      state: "TX",
      source: "lead_row",
      createdBy: "user-1",
    });
    expect(row.input).toEqual({ ads: { selfActiveAds: 0, competitors: [] } });
    expect(store.inputFromRow(row as never)).toMatchObject({
      name: "Synthetic Kitchens",
      metro: "dfw",
    });
    expect((await store.getScan(tx(), row.id))?.id).toBe(row.id);
  });

  it("refuses FL, OK, AM-1 Roofing and blank name or metro, and stores nothing", async () => {
    for (const bad of [
      lead({ state: "FL" }),
      lead({ address: "1 A St, Tulsa, OK 74103" }),
      lead({ name: "AM-1 Roofing" }),
      lead({ name: "  " }),
      lead({ metro: "" }),
    ])
      await expect(store.createScan(tx(), bad)).rejects.toThrow();
    expect(h.state.rows).toHaveLength(0);
  });

  it("a non-uuid prospect id is dropped; getScan on a non-uuid id is null without a read", async () => {
    const row = await store.createScan(tx(), lead(), {
      prospectId: "not-a-uuid",
    });
    expect(row.prospectId).toBeNull();
    expect(await store.getScan(tx(), "nope")).toBeNull();
    expect(await store.latestForProspect(tx(), "nope")).toBeNull();
  });

  it("listScans filters by metro, newest first", async () => {
    await store.createScan(tx(), lead({ name: "First Co" }));
    await store.createScan(tx(), lead({ name: "Second Co" }));
    await store.createScan(tx(), lead({ name: "Atl Co", metro: "atl" }));
    expect(
      (await store.listScans(tx(), "DFW")).map((r) => r.businessName),
    ).toEqual(["Second Co", "First Co"]);
    expect(await store.listScans(tx())).toHaveLength(3);
  });

  it("competitorPool: same metro, not itself, one per name, no empty review counts", async () => {
    const a = await store.createScan(
      tx(),
      lead({ name: "A Co", reviewCount: 50 }),
    );
    await store.createScan(tx(), lead({ name: "B Co", reviewCount: 80 }));
    await store.createScan(tx(), lead({ name: "b co", reviewCount: 90 }));
    await store.createScan(tx(), lead({ name: "Zero Co", reviewCount: 0 }));
    await store.createScan(tx(), lead({ name: "Other Metro", metro: "atl" }));
    const pool = await store.competitorPool(tx(), "dfw", a.id);
    expect(pool.map((p) => p.name)).toEqual(["b co"]); // case-insensitive dedupe keeps the newest;
  });
});

describe("store.ts queue: one job per scan", () => {
  it("a duplicate enqueue does not create a second job or a second record", async () => {
    const row = await store.createScan(tx(), lead());
    await store.enqueueScan(tx(), row.id);
    await store.enqueueScan(tx(), row.id);
    expect(h.state.jobs).toEqual([
      {
        queue: store.SCAN_QUEUE,
        data: { scanId: row.id },
        singletonKey: row.id,
      },
    ]);
    expect(h.state.rows).toHaveLength(1);
  });

  it("a duplicate worker run of the same scan reads once and keeps one finished record", async () => {
    const row = await store.createScan(tx(), lead());
    const deps = { fetcher: okFetcher, search: false, now: NOW };
    await store.runQueuedScan({ scanId: row.id }, { deps });
    const reads = urls.length;
    expect(reads).toBeGreaterThan(0);
    await store.runQueuedScan({ scanId: row.id }, { deps });
    expect(urls.length).toBe(reads); // second delivery is a no-op: row is already done
    expect(h.state.rows).toHaveLength(1);
    expect(h.state.rows[0]).toMatchObject({
      status: "done",
      mainProblem: "P8",
    });
  });

  it("progressOf counts only the recent batch", () => {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 48 * 3600_000).toISOString();
    expect(
      store.progressOf([
        { status: "queued", createdAt: now },
        { status: "done", createdAt: now },
        { status: "failed", createdAt: old },
      ]),
    ).toEqual({
      total: 2,
      queued: 1,
      running: 0,
      done: 1,
      failed: 0,
      pending: true,
    });
  });
});

describe("run.ts via executeScan: end to end on fake storage", () => {
  it("a business with no reviews saves its score and card, and opens a demo-generator prefill", async () => {
    const row = await store.createScan(
      tx(),
      lead({ name: "Zero Review Kitchens", rating: null, reviewCount: 0 }),
    );
    const done = await store.executeScan(tx(), row.id, {
      fetcher: okFetcher,
      search: false,
      now: NOW,
    });
    expect(done).toMatchObject({
      status: "done",
      mainProblem: "P8",
      secondProblem: "P7",
      businessScore: 6.5,
      fitPassed: false,
    });
    const card = done.card as never;
    expect(demoPrefill(card)).toMatchObject({
      mainProblem: "P8",
      name: "Zero Review Kitchens",
    });
    // The saved card gets its metro rank (unranked here because the fit gate failed).
    const withRank = await store.cardWithRank(tx(), row.id);
    expect(withRank?.card).toMatchObject({ rank: null, batch: null });
  });

  it("rankScans uses the latest finished scan per business and ignores other metros", async () => {
    const good = lead({ name: "Good Co" });
    for (const input of [good, { ...good, name: "Atl Co", metro: "atl" }]) {
      const r = await store.createScan(tx(), input);
      await store.executeScan(tx(), r.id, {
        fetcher: okFetcher,
        search: false,
        now: NOW,
      });
    }
    const ranking = store.rankScans(await store.listScans(tx()), "dfw");
    expect([...ranking.top30, ...ranking.unranked].map((r) => r.name)).toEqual([
      "Good Co",
    ]);
    expect(ranking.top30[0]?.rank).toBe(1);
  });

  it("a failing scan is marked failed with the reason, and the error goes on for the retry", async () => {
    const row = await store.createScan(tx(), lead());
    const bad = {
      fetcher: okFetcher,
      search: false,
      now: "not-a-date" as unknown as Date,
    };
    await expect(
      store.runQueuedScan({ scanId: row.id }, { deps: bad }),
    ).rejects.toThrow();
    expect(h.state.rows[0]).toMatchObject({ status: "failed" });
    expect(String(h.state.rows[0].error).length).toBeGreaterThan(0);
  });

  it("a missing row is left alone", async () => {
    await store.runQueuedScan(
      { scanId: "99999999-9999-4999-8999-999999999999" },
      { deps: { fetcher: okFetcher } },
    );
    expect(urls).toEqual([]);
  });
});

describe("disabled flag", () => {
  it("PROBLEM_SCAN_ENABLED off: the job does nothing, reads nothing, leaves the row queued", async () => {
    const row = await store.createScan(tx(), lead());
    h.state.flag = false;
    await store.runQueuedScan({ scanId: row.id });
    expect(passiveGetSpy).not.toHaveBeenCalled();
    expect(urls).toEqual([]);
    expect(h.state.rows[0]).toMatchObject({
      status: "queued",
      scannedAt: null,
    });
  });

  it("flag on and no injected deps: the job uses the passive fetcher (mocked here), never real fetch", async () => {
    passiveGetSpy.mockImplementation(okFetcher);
    const row = await store.createScan(tx(), lead());
    await store.runQueuedScan({ scanId: row.id });
    expect(passiveGetSpy).toHaveBeenCalled();
    expect(h.state.rows[0]).toMatchObject({ status: "done" });
  });
});

describe("tenant isolation through the service functions", () => {
  // problem_scans has no tenant column and its RLS policies admit only Kynetic staff (admin, va) and the
  // system role. The fake Tx applies that same rule, so these tests exercise the service functions under a
  // tenant-user role. The SQL itself is checked below. A real-Postgres proof is NOT part of this offline suite.
  it("a tenant user sees nothing: get, list, latestForProspect, cardWithRank, competitorPool", async () => {
    const prospect = "11111111-1111-4111-8111-111111111111";
    const mine = await store.createScan(tx(), lead(), { prospectId: prospect });
    await store.executeScan(tx(), mine.id, {
      fetcher: okFetcher,
      search: false,
      now: NOW,
    });
    expect(await store.getScan(tx(), mine.id)).not.toBeNull(); // staff can read it

    h.state.role = "tenant_user";
    expect(await store.getScan(tx(), mine.id)).toBeNull();
    expect(await store.listScans(tx(), "dfw")).toEqual([]);
    expect(await store.latestForProspect(tx(), prospect)).toBeNull();
    expect(await store.cardWithRank(tx(), mine.id)).toBeNull();
    expect(await store.competitorPool(tx(), "dfw", "x")).toEqual([]);
    await expect(
      store.createScan(tx(), lead({ name: "Intruder" })),
    ).rejects.toThrow(/row-level/);
    await expect(
      store.executeScan(tx(), mine.id, { fetcher: okFetcher }),
    ).rejects.toThrow();
  });

  it("migration SQL: RLS forced, staff-only policies, no tenant policy, auth role revoked", () => {
    const sql = readFileSync("drizzle/1640_problem_scan.sql", "utf8");
    const worker = readFileSync("drizzle/1641_problem_scan_worker.sql", "utf8");
    expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/FORCE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/REVOKE ALL ON problem_scans FROM kynetic_auth/);
    expect(sql).toMatch(
      /app_role\(\) IN \('admin','va'\) AND app_tenant_id\(\) IS NULL/,
    );
    expect(worker).toMatch(/app_role\(\) = 'system'/);
    expect(sql + worker).not.toMatch(/tenant_id\s*=/);
    expect(Object.keys(problemScans)).not.toContain("tenantId");
  });
});
