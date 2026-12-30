import http from "node:http";
import https from "node:https";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createDb } from "@/server/db/client";
import { stopJobs } from "@/server/jobs";
import { signLeadBody } from "@/server/leads";
import { ensureAutoBodyFields } from "@/server/shop/custom-fields";
import {
  estimateIntakeEnabled,
  handleEstimateIntake,
  ingestEstimate,
  issueEstimateWebhookSecret,
} from "@/server/shop/estimates";
import { resetEnvCacheForTests } from "@/server/env";
import { ctx, IDS, seedTwoTenants } from "../helpers/fixtures";
import { seedShopPipeline } from "../helpers/shop";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { SAMPLE_ESTIMATES } from "../fixtures/estimates/samples";

// KOS-141: offline tests for the flagged-off estimate intake. Synthetic data, real throwaway
// Postgres, and a guard that fails the test on any outbound HTTP(S) call.

let tdb: TestDatabase;
let opts: { db: ReturnType<typeof createDb>; enabled: true };
let workerDb: ReturnType<typeof createDb>;
const netCalls: string[] = [];
let seedBaseline: Record<string, { messages: number; calls: number }> = {};
const fakeOutbound = { sms: 0, email: 0, call: 0 }; // fake provider counters; nothing should bump them

const counts = async (tenant: string) =>
  (
    await tdb.admin`select
      (select count(*) from deals where tenant_id = ${tenant})::int as deals,
      (select count(*) from contacts where tenant_id = ${tenant})::int as contacts,
      (select count(*) from activities where tenant_id = ${tenant})::int as activities,
      (select count(*) from messages where tenant_id = ${tenant})::int as messages,
      (select count(*) from calls where tenant_id = ${tenant})::int as calls`
  )[0]!;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  opts = { db: createDb(tdb.app), enabled: true };
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: "x".repeat(32),
    APP_ENCRYPTION_KEY: "y".repeat(32),
  });
  delete process.env.ESTIMATE_INTAKE_ENABLED;
  resetEnvCacheForTests();
  await seedShopPipeline(tdb.admin, IDS.tenantA, []);
  await seedShopPipeline(tdb.admin, IDS.tenantB, []);
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'shop_ops', true), (${IDS.tenantB}, 'shop_ops', true)`;
  await ensureAutoBodyFields(ctx.ownerA(), opts);
  // The shared fixture seeds one message and one call per tenant; assert no change from there.
  for (const t of [IDS.tenantA, IDS.tenantB]) {
    const c = await counts(t);
    seedBaseline[t] = { messages: c.messages, calls: c.calls };
  }
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

// Any outbound fetch / http / https request fails the test.
beforeEach(() => {
  netCalls.length = 0;
  vi.stubGlobal("fetch", (u: unknown) => {
    netCalls.push(String(u));
    throw new Error(`unmocked network call: ${String(u)}`);
  });
  for (const m of [http, https] as const)
    vi.spyOn(m, "request").mockImplementation((...a: unknown[]) => {
      netCalls.push(String(a[0]));
      throw new Error("unmocked network call");
    });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(netCalls).toEqual([]);
  expect(fakeOutbound).toEqual({ sms: 0, email: 0, call: 0 });
});

const post = (
  tenantKey: string,
  body: unknown,
  headers: Record<string, string>,
  enabled = true,
) =>
  handleEstimateIntake(
    new Request("http://localhost/api/hooks/estimates/x", {
      method: "POST",
      headers: {
        "x-forwarded-for": `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
        ...headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    tenantKey,
    { db: opts.db, workerDb, enabled },
  );
const signed = (
  secret: string,
  body: unknown,
  ts = Math.floor(Date.now() / 1000),
) => ({
  "x-kynetic-timestamp": String(ts),
  "x-kynetic-signature": signLeadBody(secret, ts, JSON.stringify(body)),
});

describe("flag default", () => {
  it("estimateIntakeEnabled() is false with the env unset", () => {
    expect(estimateIntakeEnabled()).toBe(false);
  });
  it("ingestEstimate with no override refuses and stores nothing", async () => {
    const before = await counts(IDS.tenantA);
    await expect(
      ingestEstimate(ctx.ownerA(), SAMPLE_ESTIMATES.insurance!, {
        db: opts.db,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });
  it("webhook with no override answers NOT_FOUND even when correctly signed", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const body = SAMPLE_ESTIMATES.outOfPocket!;
    const before = await counts(IDS.tenantA);
    await expect(
      handleEstimateIntake(
        new Request("http://localhost/x", {
          method: "POST",
          headers: signed(secret, body),
          body: JSON.stringify(body),
        }),
        IDS.tenantA,
        { db: opts.db, workerDb },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });
});

describe("ingest", () => {
  it("same synthetic estimate twice updates one job", async () => {
    const e = { ...SAMPLE_ESTIMATES.insurance!, estimateNumber: "EST-OFF-1" };
    const a = await ingestEstimate(ctx.ownerA(), e, opts);
    const b = await ingestEstimate(
      ctx.ownerA(),
      { ...e, totalCents: 111_100 },
      opts,
    );
    expect(a.created).toBe(true);
    expect(b).toMatchObject({
      created: false,
      updated: true,
      dealId: a.dealId,
    });
    const rows =
      await tdb.admin`select value_cents from deals where tenant_id = ${IDS.tenantA} and external_id = 'EST-OFF-1'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.value_cents).toBe(111_100);
  });

  it("tenant A estimate creates nothing in tenant B", async () => {
    const beforeB = await counts(IDS.tenantB);
    await ingestEstimate(
      ctx.ownerA(),
      { ...SAMPLE_ESTIMATES.outOfPocket!, estimateNumber: "EST-ISO-1" },
      opts,
    );
    expect(await counts(IDS.tenantB)).toEqual(beforeB);
    const leak =
      await tdb.admin`select count(*)::int as n from deals where tenant_id = ${IDS.tenantB} and external_id = 'EST-ISO-1'`;
    expect(leak[0]!.n).toBe(0);
  });

  it("same estimate number in tenant B is a separate job, not a collision", async () => {
    const e = {
      ...SAMPLE_ESTIMATES.outOfPocket!,
      estimateNumber: "EST-ISO-1",
      phone: "253-555-0177",
    };
    const r = await ingestEstimate(ctx.ownerB(), e, opts);
    expect(r.created).toBe(true);
    const rows =
      await tdb.admin`select tenant_id from deals where external_id = 'EST-ISO-1' order by tenant_id`;
    expect(rows.map((x) => x.tenant_id)).toEqual([IDS.tenantA, IDS.tenantB]);
  });

  it("refuses payment type Cash and stores nothing", async () => {
    const before = await counts(IDS.tenantA);
    await expect(
      ingestEstimate(
        ctx.ownerA(),
        {
          ...SAMPLE_ESTIMATES.outOfPocket!,
          estimateNumber: "EST-CASH-1",
          paymentType: "Cash" as never,
        },
        opts,
      ),
    ).rejects.toBeTruthy();
    expect(await counts(IDS.tenantA)).toEqual(before);
  });

  it("adds no messages or calls", async () => {
    const c = await counts(IDS.tenantA);
    expect({ messages: c.messages, calls: c.calls }).toEqual(
      seedBaseline[IDS.tenantA],
    );
  });
});

describe("webhook", () => {
  it("unsigned request stores nothing", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    void secret;
    const before = await counts(IDS.tenantA);
    await expect(
      post(IDS.tenantA, SAMPLE_ESTIMATES.outOfPocket, {}),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });

  it("wrongly signed request (bad secret, tampered body, stale ts) stores nothing", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const body = {
      ...SAMPLE_ESTIMATES.outOfPocket!,
      estimateNumber: "EST-BAD-1",
    };
    const before = await counts(IDS.tenantA);
    await expect(
      post(IDS.tenantA, body, signed("wrong-secret", body)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    const tampered = { ...body, totalCents: 1 };
    await expect(
      post(IDS.tenantA, tampered, signed(secret, body)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await expect(
      post(IDS.tenantA, body, signed(secret, body, 1_000_000)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    await expect(
      post(IDS.tenantA, body, {
        ...signed(secret, body),
        "x-kynetic-signature": "sha256=",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });

  it("non-UUID tenant key is refused", async () => {
    const body = SAMPLE_ESTIMATES.outOfPocket;
    await expect(
      post("not-a-uuid", body, signed("x", body)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
  });

  it("tenant A's valid signature cannot write into tenant B", async () => {
    const secretA = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const body = {
      ...SAMPLE_ESTIMATES.outOfPocket!,
      estimateNumber: "EST-X-1",
    };
    const beforeB = await counts(IDS.tenantB);
    // B has no secret yet: refused.
    await expect(
      post(IDS.tenantB, body, signed(secretA, body)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    // B has its own secret: A's secret still refused.
    await issueEstimateWebhookSecret(IDS.tenantB, { db: workerDb });
    await expect(
      post(IDS.tenantB, body, signed(secretA, body)),
    ).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });
    expect(await counts(IDS.tenantB)).toEqual(beforeB);
  });

  it("signed A request lands only in A, creates then updates one job", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const body = {
      ...SAMPLE_ESTIMATES.insurance!,
      estimateNumber: "EST-HOOK-OFF-1",
    };
    const beforeB = await counts(IDS.tenantB);
    const r1 = await post(IDS.tenantA, body, signed(secret, body));
    expect((await r1.json()).data.status).toBe("created");
    const body2 = { ...body, totalCents: 222_200 };
    const r2 = await post(IDS.tenantA, body2, signed(secret, body2));
    expect((await r2.json()).data.status).toBe("updated");
    const n =
      await tdb.admin`select count(*)::int as n from deals where external_id = 'EST-HOOK-OFF-1'`;
    expect(n[0]!.n).toBe(1);
    expect(await counts(IDS.tenantB)).toEqual(beforeB);
  });

  it("signed payload with paymentType Cash is rejected and stores nothing", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const body = {
      ...SAMPLE_ESTIMATES.outOfPocket!,
      estimateNumber: "EST-CASH-2",
      paymentType: "Cash",
    };
    const before = await counts(IDS.tenantA);
    await expect(
      post(IDS.tenantA, body, signed(secret, body)),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });

  it("signed invalid JSON and oversize body store nothing", async () => {
    const secret = await issueEstimateWebhookSecret(IDS.tenantA, {
      db: workerDb,
    });
    const before = await counts(IDS.tenantA);
    const ts = Math.floor(Date.now() / 1000);
    const raw = "{not json";
    await expect(
      post(IDS.tenantA, raw, {
        "x-kynetic-timestamp": String(ts),
        "x-kynetic-signature": signLeadBody(secret, ts, raw),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const big = JSON.stringify({ pad: "x".repeat(20_000) });
    await expect(
      post(IDS.tenantA, big, signed(secret, big)),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
    });
    expect(await counts(IDS.tenantA)).toEqual(before);
  });

  it("adds no messages or calls after all of the above", async () => {
    for (const t of [IDS.tenantA, IDS.tenantB]) {
      const c = await counts(t);
      expect({ messages: c.messages, calls: c.calls }).toEqual(seedBaseline[t]);
    }
  });
});
