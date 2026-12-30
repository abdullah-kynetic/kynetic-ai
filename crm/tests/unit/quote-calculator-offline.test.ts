import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// KOS-155. Offline tests for the quote calculator: estimate rule, public input validation, token
// handling and submission. No database, no network. The database layer, rate limiter, lead intake
// and env are replaced with in-memory fakes; any fetch call fails the test. Synthetic data only.

type FakeCalc = {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  calculatorId: string;
  slug: string;
  status: "live" | "draft" | "archived";
  moduleOn: boolean;
  config: unknown;
};

const h = vi.hoisted(() => ({
  env: {
    QUOTE_CALCULATOR_PUBLIC_ENABLED: true,
    BETTER_AUTH_SECRET: "synthetic-test-secret-not-real-0123456789",
  } as Record<string, unknown>,
  calcs: [] as FakeCalc[],
  stored: [] as Array<
    Record<string, unknown> & { tenantId: string; idempotencyKey: string }
  >,
  rateHits: [] as string[],
  rateAllowed: true,
  notifications: {
    leadIngest: 0,
    email: 0,
    sms: 0,
    byTenant: {} as Record<string, number>,
  },
  ingested: [] as Array<{ tenantId: string; payload: Record<string, unknown> }>,
  fetchCalls: [] as string[],
}));

vi.mock("@/server/env", () => ({ getEnv: () => h.env }));
vi.mock("@/server/db/client", () => ({
  getDb: () => ({ fake: true }),
  createDb: () => ({}),
}));
vi.mock("@/server/security/rate-limit", async (orig) => {
  const real = await orig<typeof import("@/server/security/rate-limit")>();
  return {
    ...real,
    consumeRateLimit: async (
      _db: unknown,
      rule: { name: string },
      key: string,
    ) => {
      h.rateHits.push(`${rule.name}:${key}`);
      return h.rateAllowed
        ? { allowed: true, retryAfterSeconds: 0 }
        : { allowed: false, retryAfterSeconds: 7 };
    },
  };
});
vi.mock("@/server/tenancy", () => ({
  // public_quote_calculator(tenantSlug, slug): null for draft, archived, or module-off.
  withSystem: async (fn: (tx: unknown) => unknown) =>
    fn({
      execute: async (q: { queryChunks: unknown[] }) => {
        // Interpolated values sit in queryChunks as bare strings (or Param objects).
        const params = q.queryChunks
          .map((c) =>
            c &&
            typeof c === "object" &&
            "value" in c &&
            !Array.isArray((c as { value: unknown }).value)
              ? (c as { value: unknown }).value
              : c,
          )
          .filter((c) => typeof c === "string");
        const [tenantSlug, slug] = params;
        const c = h.calcs.find(
          (x) =>
            x.tenantSlug === tenantSlug &&
            x.slug === slug &&
            x.status === "live" &&
            x.moduleOn,
        );
        if (!c) return [];
        return [
          {
            tenant_id: c.tenantId,
            tenant_name: c.tenantName,
            brand_color: null,
            calculator_id: c.calculatorId,
            slug: c.slug,
            name: "Synthetic calculator",
            config: c.config,
            disclaimer: DISCLAIMER,
            success_message: "Thanks, we will be in touch.",
            allowed_embed_origins: [],
          },
        ];
      },
    }),
  withTenant: async (ctx: { tenantId: string }, fn: (tx: unknown) => unknown) =>
    fn({
      insert: () => ({
        values: async (
          v: Record<string, unknown> & {
            tenantId: string;
            idempotencyKey: string;
          },
        ) => {
          if (
            h.stored.some(
              (s) =>
                s.tenantId === v.tenantId &&
                s.idempotencyKey === v.idempotencyKey,
            )
          )
            throw Object.assign(new Error("duplicate key"), { code: "23505" });
          h.stored.push({ ...v, tenantId: ctx.tenantId });
        },
      }),
    }),
}));
vi.mock("@/server/leads", async (orig) => {
  const real = await orig<typeof import("@/server/leads")>();
  return {
    ...real,
    // Fake notification sink: one counter per accepted lead, per tenant. Nothing is sent.
    ingestLead: async (tenantId: string, payload: Record<string, unknown>) => {
      h.ingested.push({ tenantId, payload });
      h.notifications.leadIngest += 1;
      h.notifications.byTenant[tenantId] =
        (h.notifications.byTenant[tenantId] ?? 0) + 1;
    },
  };
});

import { AppError, RateLimitedError } from "@/server/errors";
import {
  calculatorConfigSchema,
  computeEstimate,
  DEFAULT_DISCLAIMER,
  disclaimerSchema,
  EstimateInputError,
  estimateFor,
  formatDollars,
  issueCalcToken,
  loadPublicCalculator,
  QuoteCalculatorPausedError,
  quoteCalculatorPublicEnabled,
  readCalcToken,
  submitCalculatorLead,
} from "@/server/quote-calculator";

const DISCLAIMER = DEFAULT_DISCLAIMER;

const config = calculatorConfigSchema.parse({
  rounding: 100,
  projectTypes: [
    {
      key: "kitchen",
      label: "Kitchen remodel",
      unit: "sqft",
      unitLabel: "sq ft",
      lowPerUnit: 100,
      highPerUnit: 200,
      minTotal: 5000,
      minSize: 50,
      maxSize: 1000,
    },
    {
      key: "roof",
      label: "Roof repair",
      unit: "flat",
      lowPerUnit: 1500,
      highPerUnit: 4000,
    },
  ],
  finishLevels: [
    { key: "standard", label: "Standard", multiplier: 1 },
    { key: "premium", label: "Premium", multiplier: 1.5 },
  ],
});

const T0 = new Date("2026-01-15T12:00:00Z");
const LATER = new Date(T0.getTime() + 10_000);
const A = {
  tenantId: "tenant-a",
  tenantSlug: "acme-synthetic",
  calculatorId: "calc-a",
};
const B = {
  tenantId: "tenant-b",
  tenantSlug: "bravo-synthetic",
  calculatorId: "calc-b",
};

function seed(over: Partial<FakeCalc> = {}, base = A) {
  h.calcs.push({
    ...base,
    tenantName: `${base.tenantSlug} name`,
    slug: "main",
    status: "live",
    moduleOn: true,
    config,
    ...over,
  });
}
const where = (t = A) => ({ tenantSlug: t.tenantSlug, slug: "main" });
const lead = (over: Record<string, unknown> = {}, t = A) => ({
  ...where(t),
  projectType: "kitchen",
  size: 200,
  finish: "standard",
  ip: "203.0.113.5",
  email: "synthetic@example.test",
  renderToken: issueCalcToken(t.calculatorId, T0),
  ...over,
});
const submit = (over: Record<string, unknown> = {}, t = A, now = LATER) =>
  submitCalculatorLead(lead(over, t) as never, { now });

beforeEach(() => {
  h.env.QUOTE_CALCULATOR_PUBLIC_ENABLED = true;
  h.calcs.length = 0;
  h.stored.length = 0;
  h.rateHits.length = 0;
  h.ingested.length = 0;
  h.rateAllowed = true;
  h.notifications = { leadIngest: 0, email: 0, sms: 0, byTenant: {} };
  h.fetchCalls.length = 0;
  vi.stubGlobal("fetch", (...a: unknown[]) => {
    h.fetchCalls.push(String(a[0]));
    throw new Error(`Unmocked network call blocked: ${String(a[0])}`);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  // Every test must stay offline and must never send email or SMS.
  expect(h.fetchCalls).toEqual([]);
  expect(h.notifications.email).toBe(0);
  expect(h.notifications.sms).toBe(0);
});

describe("config.ts estimate rule", () => {
  it("returns a documented range and keeps the not-a-guarantee disclaimer", () => {
    const e = computeEstimate(config, {
      projectType: "kitchen",
      size: 200,
      finish: "standard",
    });
    expect(e).toMatchObject({ low: 20000, high: 40000, size: 200 });
    expect(formatDollars(e.high)).toBe("$40,000");
    expect(DEFAULT_DISCLAIMER).toMatch(/not a guarantee/i);
    expect(disclaimerSchema.safeParse(DEFAULT_DISCLAIMER).success).toBe(true);
    expect(
      disclaimerSchema.safeParse("Estimates are final prices for every job.")
        .success,
    ).toBe(false);
  });
  it.each([
    [
      "missing size",
      { projectType: "kitchen", finish: "standard" },
      "size",
      "invalid",
    ],
    [
      "empty size",
      { projectType: "kitchen", size: "", finish: "standard" },
      "size",
      "invalid",
    ],
    [
      "NaN size",
      { projectType: "kitchen", size: "abc", finish: "standard" },
      "size",
      "invalid",
    ],
    [
      "negative size",
      { projectType: "kitchen", size: -5, finish: "standard" },
      "size",
      "out_of_range",
    ],
    [
      "zero size",
      { projectType: "kitchen", size: 0, finish: "standard" },
      "size",
      "out_of_range",
    ],
    [
      "too big",
      { projectType: "kitchen", size: 1001, finish: "standard" },
      "size",
      "out_of_range",
    ],
    [
      "unknown type",
      { projectType: "pool", size: 100, finish: "standard" },
      "projectType",
      "invalid_option",
    ],
    [
      "missing finish",
      { projectType: "roof", finish: "" },
      "finish",
      "invalid_option",
    ],
  ])("rejects %s", (_n, input, field, code) => {
    try {
      computeEstimate(config, input as never);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EstimateInputError);
      expect((e as EstimateInputError).fieldErrors[field]).toEqual([code]);
    }
  });
  it("rejects bad configs: duplicate keys, high below low, extra keys", () => {
    const dup = {
      ...config,
      projectTypes: [config.projectTypes[0], config.projectTypes[0]],
    };
    expect(calculatorConfigSchema.safeParse(dup).success).toBe(false);
    const inverted = structuredClone(config);
    inverted.projectTypes[0].highPerUnit = 1;
    expect(calculatorConfigSchema.safeParse(inverted).success).toBe(false);
    expect(
      calculatorConfigSchema.safeParse({ ...config, price: 1 }).success,
    ).toBe(false);
  });
});

describe("public.ts", () => {
  it("reads the public flag and returns null for draft, archived, module-off and unknown", async () => {
    expect(quoteCalculatorPublicEnabled()).toBe(true);
    h.env.QUOTE_CALCULATOR_PUBLIC_ENABLED = false;
    expect(quoteCalculatorPublicEnabled()).toBe(false);
    seed();
    seed({ slug: "d", status: "draft" });
    seed({ slug: "x", status: "archived" });
    seed({ slug: "m", moduleOn: false });
    expect(
      (await loadPublicCalculator(where()))?.config.projectTypes,
    ).toHaveLength(2);
    for (const slug of ["d", "x", "m", "nope"])
      expect(
        await loadPublicCalculator({ tenantSlug: A.tenantSlug, slug }),
      ).toBeNull();
  });
  it("returns null when the stored config no longer parses", async () => {
    seed({ config: { projectTypes: [] } });
    expect(await loadPublicCalculator(where())).toBeNull();
  });
  it("accepts a fresh token and refuses forged, other-calculator, expired and future tokens", () => {
    const t = issueCalcToken("calc-a", T0);
    expect(readCalcToken("calc-a", t, LATER)?.getTime()).toBe(T0.getTime());
    expect(readCalcToken("calc-b", t, LATER)).toBeNull();
    expect(readCalcToken("calc-a", undefined, LATER)).toBeNull();
    expect(readCalcToken("calc-a", "garbage", LATER)).toBeNull();
    expect(readCalcToken("calc-a", `${T0.getTime()}.AAAA`, LATER)).toBeNull();
    expect(
      readCalcToken("calc-a", t, new Date(T0.getTime() + 2 * 3600_000 + 1)),
    ).toBeNull();
    expect(
      readCalcToken(
        "calc-a",
        issueCalcToken("calc-a", new Date(LATER.getTime() + 600_000)),
        LATER,
      ),
    ).toBeNull();
  });
});

describe("submit.ts estimateFor", () => {
  it("returns the estimate range and disclaimer and stores nothing", async () => {
    seed();
    const r = await estimateFor(
      {
        ...where(),
        projectType: "kitchen",
        size: 200,
        finish: "premium",
        ip: "203.0.113.5",
      },
      { now: T0 },
    );
    expect(r.range).toBe("$30,000 to $60,000");
    expect(r.disclaimer).toBe(DEFAULT_DISCLAIMER);
    expect(h.stored).toHaveLength(0);
    expect(h.rateHits).toEqual(["quote_calc_view_ip:203.0.113.5"]);
  });
  it("maps bad input to VALIDATION_FAILED with field errors and stores nothing", async () => {
    seed();
    const err = await estimateFor(
      {
        ...where(),
        projectType: "kitchen",
        size: -1,
        finish: "standard",
        ip: "203.0.113.5",
      },
      { now: T0 },
    ).catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(
      err.fieldErrors?.size ?? err.details?.fieldErrors?.size,
    ).toBeDefined();
    expect(h.stored).toHaveLength(0);
  });
  it("is paused when the public flag is off, before touching the rate limiter", async () => {
    seed();
    h.env.QUOTE_CALCULATOR_PUBLIC_ENABLED = false;
    await expect(
      estimateFor({
        ...where(),
        projectType: "roof",
        finish: "standard",
        ip: "203.0.113.5",
      }),
    ).rejects.toBeInstanceOf(QuoteCalculatorPausedError);
    expect(h.rateHits).toEqual([]);
  });
  it("returns NOT_FOUND for a module-off calculator and rate-limits first", async () => {
    seed({ moduleOn: false });
    const base = {
      ...where(),
      projectType: "roof",
      finish: "standard",
      ip: "203.0.113.5",
    };
    expect((await estimateFor(base).catch((e) => e)).code).toBe("NOT_FOUND");
    h.rateAllowed = false;
    await expect(estimateFor(base)).rejects.toBeInstanceOf(RateLimitedError);
  });
});

describe("submit.ts submitCalculatorLead", () => {
  it("stores one row, recomputes the estimate server-side and notifies once", async () => {
    seed();
    const r = await submit({
      firstName: "Sam",
      message: "Synthetic note",
      estimate: { low: 1, high: 2 },
      idempotencyKey: "key-0000-0001",
    });
    expect(r).toMatchObject({
      status: "accepted",
      range: "$20,000 to $40,000",
    });
    expect(h.stored).toHaveLength(1);
    expect(h.stored[0]).toMatchObject({
      tenantId: A.tenantId,
      calculatorId: A.calculatorId,
      estimateLow: 20000,
      estimateHigh: 40000,
    });
    expect(h.ingested).toHaveLength(1);
    expect(h.ingested[0].payload).toMatchObject({
      source: "calc-main",
      projectType: "Kitchen remodel",
    });
    expect(h.notifications).toMatchObject({
      leadIngest: 1,
      byTenant: { [A.tenantId]: 1 },
    });
    expect(h.rateHits).toEqual(["quote_calc_submit_ip:203.0.113.5"]);
  });
  it.each([
    ["negative size", { size: -10 }, "size"],
    ["missing size", { size: undefined }, "size"],
    ["missing finish", { finish: undefined }, "finish"],
  ])("rejects %s without storing or notifying", async (_n, over, field) => {
    seed();
    const err = await submit(over).catch((e) => e);
    expect(err.code).toBe("VALIDATION_FAILED");
    expect(JSON.stringify(err)).toContain(field);
    expect(h.stored).toHaveLength(0);
    expect(h.notifications.leadIngest).toBe(0);
  });
  it("rejects a bad token, no contact, and a bad idempotency key without storing", async () => {
    seed();
    expect((await submit({ renderToken: "x.y" }).catch((e) => e)).code).toBe(
      "VALIDATION_FAILED",
    );
    expect(
      (await submit({ email: undefined, phone: undefined }).catch((e) => e))
        .code,
    ).toBe("VALIDATION_FAILED");
    expect(
      (await submit({ idempotencyKey: "short" }).catch((e) => e)).code,
    ).toBe("VALIDATION_FAILED");
    expect((await submit({ email: "not-an-email" }).catch((e) => e)).code).toBe(
      "VALIDATION_FAILED",
    );
    expect(h.stored).toHaveLength(0);
    expect(h.notifications.leadIngest).toBe(0);
  });
  it("looks like success but stores nothing for a honeypot or a too-fast fill", async () => {
    seed();
    expect((await submit({ honeypot: "bot" })).status).toBe("accepted");
    expect((await submit({}, A, new Date(T0.getTime() + 1000))).status).toBe(
      "accepted",
    );
    expect(h.stored).toHaveLength(0);
    expect(h.notifications.leadIngest).toBe(0);
  });
  it("treats a repeated submission as a duplicate with one row and one notification", async () => {
    seed();
    const first = await submit({ idempotencyKey: "repeat-key-1" });
    const second = await submit({ idempotencyKey: "repeat-key-1" });
    expect([first.status, second.status]).toEqual(["accepted", "duplicate"]);
    expect(h.stored).toHaveLength(1);
    expect(h.notifications.leadIngest).toBe(1);
  });
  it("derives the same key for an identical repeat in the same 10-minute window", async () => {
    seed();
    await submit({});
    const again = await submit({});
    expect(again.status).toBe("duplicate");
    expect(h.stored).toHaveLength(1);
  });
  it("is paused when the flag is off and stores nothing", async () => {
    seed();
    h.env.QUOTE_CALCULATOR_PUBLIC_ENABLED = false;
    await expect(submit({})).rejects.toBeInstanceOf(QuoteCalculatorPausedError);
    expect(h.stored).toHaveLength(0);
  });
  it("refuses a disabled-module calculator the same as an unknown one", async () => {
    seed({ moduleOn: false });
    seed({ status: "draft", slug: "main" }, B);
    expect((await submit({}).catch((e) => e)).code).toBe("NOT_FOUND");
    expect((await submit({}, B).catch((e) => e)).code).toBe("NOT_FOUND");
    expect(h.stored).toHaveLength(0);
    expect(h.notifications.leadIngest).toBe(0);
  });
  it("rate-limit refusal stores nothing", async () => {
    seed();
    h.rateAllowed = false;
    await expect(submit({})).rejects.toBeInstanceOf(RateLimitedError);
    expect(h.stored).toHaveLength(0);
  });
});

describe("two synthetic tenants", () => {
  it("keeps rows, estimates and notification counters separate per tenant", async () => {
    seed();
    seed(
      {
        config: calculatorConfigSchema.parse({
          rounding: 10,
          projectTypes: [
            {
              key: "kitchen",
              label: "Kitchen B",
              unit: "sqft",
              lowPerUnit: 10,
              highPerUnit: 20,
            },
          ],
          finishLevels: [{ key: "standard", label: "Standard", multiplier: 1 }],
        }),
      },
      B,
    );
    const a = await submit({ size: 100 }, A);
    const b = await submit({ size: 100 }, B);
    expect(a.range).toBe("$10,000 to $20,000");
    expect(b.range).toBe("$1,000 to $2,000");
    await submit({ size: 100, email: "second@example.test" }, A);
    expect(h.stored.map((s) => s.tenantId).sort()).toEqual([
      A.tenantId,
      A.tenantId,
      B.tenantId,
    ]);
    expect(h.notifications.byTenant).toEqual({
      [A.tenantId]: 2,
      [B.tenantId]: 1,
    });
    // A token for tenant A's calculator does not work on tenant B's.
    const cross = await submit(
      { renderToken: issueCalcToken(A.calculatorId, T0) },
      B,
    ).catch((e) => e);
    expect(cross.code).toBe("VALIDATION_FAILED");
    expect(h.stored).toHaveLength(3);
  });
  it("one tenant with the module off does not affect the other", async () => {
    seed();
    seed({ moduleOn: false }, B);
    expect((await submit({}, A)).status).toBe("accepted");
    expect((await submit({}, B).catch((e) => e)).code).toBe("NOT_FOUND");
    expect(h.notifications.byTenant).toEqual({ [A.tenantId]: 1 });
  });
});
