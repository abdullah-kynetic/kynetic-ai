// KOS-104. Offline characterization tests for src/server/agency/pricing.ts, catalog-placement.ts and
// catalog-readiness.ts. They record what the code does today. They do not approve or change any price.
// No database: the agency transaction wrapper is replaced by an in-memory fake. Any real network call fails.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import net from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  queue: [] as unknown[][],
  executed: 0,
  audits: [] as Record<string, unknown>[],
}));

vi.mock("@/server/agency/index", () => ({
  inAgency: async (
    _c: unknown,
    fn: (tx: unknown, tenantId: string) => Promise<unknown>,
  ) =>
    fn(
      {
        execute: async () => {
          state.executed += 1;
          return state.queue.shift() ?? [];
        },
      },
      "tenant-synthetic",
    ),
}));
vi.mock("@/server/audit", () => ({
  audit: async (_tx: unknown, e: Record<string, unknown>) => {
    state.audits.push(e);
  },
}));

import {
  createCatalogItem,
  listPricingCatalog,
  setCatalogItemStatus,
  updateCatalogItem,
  updatePricingSettings,
} from "@/server/agency/pricing";
import {
  BUNDLED_INTO,
  MANAGED_AI_TEAM_LABEL,
  MANAGED_AI_TEAM_NOTE,
  PLACEMENT_LABEL,
  PLACEMENT_ORDER,
} from "@/server/agency/catalog-placement";
import {
  CATALOG_READINESS,
  readinessFor,
  readinessLabel,
} from "@/server/agency/catalog-readiness";
import { MODULE_KEYS } from "@/server/modules/keys";
import type { StaffCaller } from "@/server/admin/users";

const admin = { id: "u-admin", kyneticRole: "admin" } as unknown as StaffCaller;
const support = {
  id: "u-support",
  kyneticRole: "support",
} as unknown as StaffCaller;
const ID = "11111111-1111-4111-8111-111111111111";

const row = (over: Record<string, unknown> = {}) => ({
  id: ID,
  key: "speed_to_lead",
  name: "Synthetic system",
  phase: 1,
  setup_cents: 300000,
  monthly_cents: 60000,
  anchor_setup_cents: null,
  anchor_monthly_cents: null,
  needs_consent: false,
  status: "draft",
  placement: "core",
  sort_order: 30,
  updated_at: "2026-12-30T00:00:00Z",
  ...over,
});

/** Draft seed rows read from migration 1650 (the current draft catalog). No database needed. */
function seededDraftCatalog() {
  const sql = readFileSync(
    join(__dirname, "../../drizzle/1650_catalog_playbook_alignment.sql"),
    "utf8",
  );
  const fn = sql.slice(
    sql.indexOf("CREATE OR REPLACE FUNCTION seed_phase1_catalog"),
  );
  const out: Record<
    string,
    {
      name: string;
      setup: number;
      monthly: number;
      consent: boolean;
      status: string;
      placement: string;
    }
  > = {};
  for (const m of fn.matchAll(
    /\(p_tenant,'([a-z_]+)','([^']+)',1,(\d+),(\d+),(true|false),'(\w+)',\d+,'(\w+)'\)/g,
  ))
    out[m[1]!] = {
      name: m[2]!,
      setup: Number(m[3]),
      monthly: Number(m[4]),
      consent: m[5] === "true",
      status: m[6]!,
      placement: m[7]!,
    };
  return out;
}

// Recorded 2026-12-30 from migration 1650. A change here means a draft price moved: compare, do not approve.
const RECORDED_DRAFT = {
  quote_follow_up: {
    setup: 200000,
    monthly: 40000,
    placement: "core",
    consent: false,
  },
  reactivation: {
    setup: 150000,
    monthly: 30000,
    placement: "core",
    consent: true,
  },
  speed_to_lead: {
    setup: 300000,
    monthly: 60000,
    placement: "core",
    consent: false,
  },
  review_requests: {
    setup: 100000,
    monthly: 20000,
    placement: "core",
    consent: false,
  },
  referral_requests: {
    setup: 100000,
    monthly: 20000,
    placement: "core",
    consent: false,
  },
  full_seo: {
    setup: 250000,
    monthly: 100000,
    placement: "add_on",
    consent: false,
  },
  quote_calculator: {
    setup: 250000,
    monthly: 30000,
    placement: "custom_project",
    consent: false,
  },
} as const;

let fetchSpy: ReturnType<typeof vi.fn>;
let connectSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  state.queue = [];
  state.executed = 0;
  state.audits = [];
  fetchSpy = vi.fn(() => {
    throw new Error("Unmocked network call: fetch");
  });
  vi.stubGlobal("fetch", fetchSpy);
  connectSpy = vi
    .spyOn(net.Socket.prototype, "connect")
    .mockImplementation(() => {
      throw new Error("Unmocked network call: socket");
    });
});
afterEach(() => {
  // The guard: a test that touched the network would have thrown, and the spies must be untouched.
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(connectSpy).not.toHaveBeenCalled();
  connectSpy.mockRestore();
  vi.unstubAllGlobals();
});

describe("KOS-104 draft catalog snapshot (migration 1650)", () => {
  it("the seeded draft catalog matches the recorded draft prices, all draft, none approved", () => {
    const seeded = seededDraftCatalog();
    expect(Object.keys(seeded).sort()).toEqual(
      Object.keys(RECORDED_DRAFT).sort(),
    );
    for (const [key, rec] of Object.entries(RECORDED_DRAFT)) {
      const s = seeded[key]!;
      expect([s.setup, s.monthly, s.placement, s.consent], key).toEqual([
        rec.setup,
        rec.monthly,
        rec.placement,
        rec.consent,
      ]);
      expect(s.status, key).toBe("draft");
    }
  });

  it("seven seeded systems; the two bundled ones have no catalog row of their own", () => {
    const seeded = seededDraftCatalog();
    expect(Object.keys(seeded)).toHaveLength(7);
    for (const bundled of Object.keys(BUNDLED_INTO))
      expect(seeded[bundled]).toBeUndefined();
  });

  it("every seeded system has a readiness entry; every bundled one points at a seeded row", () => {
    const seeded = seededDraftCatalog();
    for (const key of Object.keys(seeded))
      expect(readinessFor(key), key).not.toBeNull();
    for (const [bundled, parent] of Object.entries(BUNDLED_INTO)) {
      expect(seeded[parent], parent).toBeDefined();
      expect(readinessFor(bundled)!.bundledInto).toBe(parent);
    }
  });

  it("seed prices are whole cents and the monthly fee is below the setup fee", () => {
    for (const [key, s] of Object.entries(seededDraftCatalog())) {
      expect(
        Number.isInteger(s.setup) && Number.isInteger(s.monthly),
        key,
      ).toBe(true);
      expect(s.monthly, key).toBeLessThanOrEqual(s.setup);
    }
  });
});

describe("KOS-104 placement and readiness (pure)", () => {
  it("placement labels and order cover all three placements", () => {
    expect(PLACEMENT_ORDER).toEqual(["core", "add_on", "custom_project"]);
    expect(Object.keys(PLACEMENT_LABEL).sort()).toEqual(
      [...PLACEMENT_ORDER].sort(),
    );
    expect(PLACEMENT_LABEL).toEqual({
      core: "Core Phase 1 system",
      add_on: "Add-on",
      custom_project: "Custom-project wedge",
    });
  });

  it("the Managed AI Team wording holds no price and no em dash", () => {
    expect(MANAGED_AI_TEAM_LABEL).toBe("Managed AI Team");
    expect(MANAGED_AI_TEAM_NOTE).not.toMatch(/\$|\d/);
    expect(MANAGED_AI_TEAM_NOTE).not.toMatch(/—/);
  });

  it("BUNDLED_INTO and CATALOG_READINESS.bundledInto agree", () => {
    const fromReadiness = Object.fromEntries(
      Object.entries(CATALOG_READINESS)
        .filter(([, r]) => r.bundledInto)
        .map(([k, r]) => [k, r.bundledInto]),
    );
    expect(fromReadiness).toEqual(BUNDLED_INTO);
  });

  it("readiness labels and prototype-key lookups", () => {
    expect(readinessLabel(null)).toBe("Not mapped yet");
    expect(readinessLabel(readinessFor("reactivation"))).toBe(
      "Ready: module exists",
    );
    expect(
      readinessLabel({ status: "catalog_only", modules: [], note: "" }),
    ).toBe("Catalog only");
    for (const k of ["toString", "__proto__", "constructor", "hasOwnProperty"])
      expect(readinessFor(k), k).toBeNull();
    expect(readinessFor("")).toBeNull();
  });

  it("every module named in readiness is a real module key; readiness holds no price", () => {
    for (const [k, r] of Object.entries(CATALOG_READINESS)) {
      for (const m of r.modules)
        expect(MODULE_KEYS as readonly string[], k).toContain(m);
      expect(r.note, k).not.toMatch(/\$\s?\d/);
    }
  });
});

describe("KOS-104 pricing.ts with an in-memory transaction", () => {
  it("a non-admin is refused before any query runs", async () => {
    await expect(listPricingCatalog(support)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(createCatalogItem(support, {})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(setCatalogItemStatus(support, {})).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(state.executed).toBe(0);
  });

  it("listing maps stored cents to the current draft price and keeps status draft", async () => {
    state.queue.push([
      row(),
      row({
        id: ID.replace(/1/g, "2"),
        key: "reactivation",
        setup_cents: 150000,
        monthly_cents: 30000,
        needs_consent: true,
        sort_order: 20,
      }),
    ]);
    const items = await listPricingCatalog(admin);
    expect(
      items.map((i) => [i.key, i.setupCents, i.monthlyCents, i.status]),
    ).toEqual([
      ["speed_to_lead", 300000, 60000, "draft"],
      ["reactivation", 150000, 30000, "draft"],
    ]);
  });

  it("create rejects invalid prices and keys, then stores a new item as given with an audit entry", async () => {
    const ok = {
      key: "synthetic_system",
      name: "Synthetic",
      phase: 1,
      setupCents: 100,
      monthlyCents: 50,
      anchorSetupCents: null,
      anchorMonthlyCents: null,
      needsConsent: false,
      sortOrder: 1,
    };
    for (const bad of [
      { ...ok, setupCents: -1 },
      { ...ok, setupCents: 1.5 },
      { ...ok, monthlyCents: 100_000_001 },
      { ...ok, setupCents: Number.NaN },
      { ...ok, key: "Bad Key" },
      { ...ok, phase: 4 },
      { ...ok, name: "   " },
      { ...ok, placement: "bundle" },
      { ...ok, extra: 1 },
    ])
      await expect(createCatalogItem(admin, bad)).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    expect(state.executed).toBe(0);

    state.queue.push([
      row({
        key: "synthetic_system",
        name: "Synthetic",
        setup_cents: 100,
        monthly_cents: 50,
      }),
    ]);
    const item = await createCatalogItem(admin, ok);
    expect([
      item.setupCents,
      item.monthlyCents,
      item.status,
      item.placement,
    ]).toEqual([100, 50, "draft", "core"]);
    expect(state.audits.map((a) => a.action)).toEqual([
      "pricing.catalog.create",
    ]);
  });

  it("create on an existing key is a conflict", async () => {
    state.queue.push([]);
    await expect(
      createCatalogItem(admin, {
        key: "speed_to_lead",
        name: "x",
        phase: 1,
        setupCents: 0,
        monthlyCents: 0,
        anchorSetupCents: null,
        anchorMonthlyCents: null,
        needsConsent: false,
        sortOrder: 0,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("update validates quantities (cents) and needs at least one field besides the id", async () => {
    await expect(updateCatalogItem(admin, { id: ID })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    await expect(
      updateCatalogItem(admin, { id: "nope", setupCents: 1 }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    for (const v of [-1, 0.5, 1e12, Number.POSITIVE_INFINITY, "100", null])
      await expect(
        updateCatalogItem(admin, { id: ID, setupCents: v }),
      ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(state.executed).toBe(0);
    // Boundaries accepted: 0 and the 100,000,000 cap.
    state.queue.push([row()], [row({ setup_cents: 0 })]);
    expect(
      (await updateCatalogItem(admin, { id: ID, setupCents: 0 })).setupCents,
    ).toBe(0);
    state.queue.push([row()], [row({ setup_cents: 100_000_000 })]);
    expect(
      (await updateCatalogItem(admin, { id: ID, setupCents: 100_000_000 }))
        .setupCents,
    ).toBe(100_000_000);
  });

  it("update of a missing item is NOT_FOUND", async () => {
    state.queue.push([]);
    await expect(
      updateCatalogItem(admin, { id: ID, setupCents: 1 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("update audits only the changed fields", async () => {
    state.queue.push([row()], [row({ monthly_cents: 55000 })]);
    await updateCatalogItem(admin, { id: ID, monthlyCents: 55000 });
    expect(state.audits[0]).toMatchObject({
      action: "pricing.catalog.update",
      before: { monthlyCents: 60000 },
      after: { monthlyCents: 55000 },
    });
  });

  it("only an explicit status call approves; the record is audited (this test never calls it with approved on real data)", async () => {
    await expect(
      setCatalogItemStatus(admin, { id: ID, status: "live" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    state.queue.push([row()], [row({ status: "draft" })]);
    const back = await setCatalogItemStatus(admin, { id: ID, status: "draft" });
    expect(back.status).toBe("draft");
    expect(state.audits[0]).toMatchObject({
      before: { status: "draft" },
      after: { status: "draft" },
    });
  });

  it("editing a price does not change the status (a draft stays draft)", async () => {
    state.queue.push([row()], [row({ setup_cents: 123400 })]);
    expect(
      (await updateCatalogItem(admin, { id: ID, setupCents: 123400 })).status,
    ).toBe("draft");
  });

  it("settings patch validation: percent bounds, strict keys, empty patch", async () => {
    for (const bad of [
      {},
      { floorPercent: 101 },
      { floorPercent: -1 },
      { floorPercent: 12.5 },
      { termDiscount6Percent: 101 },
      { ratioCapPercent: 99 },
      { tenXMultiple: 0 },
      { unknown: 1 },
    ])
      await expect(updatePricingSettings(admin, bad)).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    expect(state.executed).toBe(0);
  });
});
