import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/server/db/client";
import { stopJobs } from "@/server/jobs";
import { revokeConsent } from "@/server/consent";
import { withTenant } from "@/server/tenancy";
import {
  autoRequestReview,
  hashLinkToken,
  saveReviewSettings,
  REVIEW_SETTING_DEFAULTS,
} from "@/server/reviews";
import { IDS, seedTwoTenants, type SeededTenant } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

let tdb: TestDatabase;
let db: Db;
let a: SeededTenant;
let b: SeededTenant;
const sys = (tenantId: string) => ({ tenantId, role: "system" as const });
const uuid = () => crypto.randomUUID();

const request = (
  tenantId: string,
  contactId: string,
  sourceRef = uuid(),
  now = new Date("2026-12-16T18:00:00Z"),
) =>
  withTenant(
    sys(tenantId),
    (tx) =>
      autoRequestReview(
        sys(tenantId),
        tx,
        { contactId, source: "appointment", sourceRef },
        now,
      ),
    { db },
  );
const settings = (tenantId: string, over: object = {}) =>
  withTenant(
    sys(tenantId),
    (tx) =>
      saveReviewSettings(tx, {
        ...REVIEW_SETTING_DEFAULTS,
        autoRequestEnabled: true,
        ...over,
      }),
    { db },
  );
const clear = async () => {
  await tdb.admin`delete from review_requests`;
  await tdb.admin`delete from review_settings`;
};

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  ({ a, b } = await seedTwoTenants(tdb.admin));
  await tdb.admin`delete from tenant_modules where module_key = 'opm' and tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level, config) values
    (${IDS.tenantA}, 'opm', true, '', '{"review_url":"https://g.page/r/example/review"}'::jsonb),
    (${IDS.tenantB}, 'opm', true, '', '{}'::jsonb)`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: "integration-only-secret-not-real-000000000000",
    APP_ENCRYPTION_KEY: "integration-only-encryption-key-not-real",
  });
});
afterAll(async () => {
  await stopJobs();
  await tdb?.drop();
});

describe("SPEC-2-07 automatic review requests", () => {
  it("SPEC-2-07-A1 every completed appointment queues exactly one request", async () => {
    await clear();
    await settings(IDS.tenantA);
    const r = await request(IDS.tenantA, a.contactId);
    expect(r.status).toBe("queued");
    const rows =
      await tdb.admin`select source, channel, status, send_after, requested_at from review_requests`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source: "appointment",
      channel: "sms",
      status: "queued",
    });
    expect(
      new Date(rows[0].send_after).getTime() -
        new Date(rows[0].requested_at).getTime(),
    ).toBe(1440 * 60_000);
  });

  it("SPEC-2-07-A3 second completion inside the window queues nothing; after it, queues", async () => {
    await clear();
    await settings(IDS.tenantA, { windowDays: 30 });
    expect((await request(IDS.tenantA, a.contactId)).status).toBe("queued");
    expect(await request(IDS.tenantA, a.contactId)).toEqual({
      status: "skipped",
      reason: "window",
    });
    const later = new Date("2027-02-01T18:00:00Z");
    expect(
      (await request(IDS.tenantA, a.contactId, uuid(), later)).status,
    ).toBe("queued");
  });

  it("SPEC-2-07-A4 the same completion event queues once", async () => {
    await clear();
    await settings(IDS.tenantA, { windowDays: 7 });
    const ref = uuid();
    expect((await request(IDS.tenantA, a.contactId, ref)).status).toBe(
      "queued",
    );
    expect(await request(IDS.tenantA, a.contactId, ref)).toEqual({
      status: "skipped",
      reason: "duplicate",
    });
    const [n] = await tdb.admin`select count(*)::int as n from review_requests`;
    expect(n.n).toBe(1);
  });

  it("SPEC-2-07-A7 auto request off queues nothing", async () => {
    await clear();
    await settings(IDS.tenantA, { autoRequestEnabled: false });
    expect(await request(IDS.tenantA, a.contactId)).toEqual({
      status: "skipped",
      reason: "disabled",
    });
    const [n] = await tdb.admin`select count(*)::int as n from review_requests`;
    expect(n.n).toBe(0);
  });

  it("SPEC-2-07-A9 a contact with no consent for the chosen channel gets no request", async () => {
    await clear();
    await settings(IDS.tenantA, { channelPreference: "email" });
    const r = await request(IDS.tenantA, a.contactId);
    expect(r).toEqual({ status: "skipped", reason: "no_consent" });
  });

  it("SPEC-2-07-A2 an opted-out contact gets none", async () => {
    await clear();
    await settings(IDS.tenantA);
    await revokeConsent(
      sys(IDS.tenantA),
      { contactId: a.contactId, channel: "sms", source: "sms_keyword" },
      { db },
    );
    expect(await request(IDS.tenantA, a.contactId)).toEqual({
      status: "skipped",
      reason: "no_consent",
    });
    const [n] = await tdb.admin`select count(*)::int as n from review_requests`;
    expect(n.n).toBe(0);
  });

  it("SPEC-2-07-A10 redirect records one click and unknown token resolves to nothing", async () => {
    await clear();
    await settings(IDS.tenantA);
    const token = "a".repeat(32);
    await tdb.admin`insert into review_requests (tenant_id, contact_id, channel, status, source, link_token_hash)
      values (${IDS.tenantA}, ${a.contactId}, 'sms', 'sent', 'appointment', ${hashLinkToken(token)})`;
    const first = await db.execute(
      (await import("drizzle-orm"))
        .sql`select review_redirect_target(${hashLinkToken(token)}) as t`,
    );
    expect(Array.from(first)[0]).toMatchObject({
      t: "https://g.page/r/example/review",
    });
    const [c1] = await tdb.admin`select clicked_at from review_requests`;
    await new Promise((r) => setTimeout(r, 20));
    await db.execute(
      (await import("drizzle-orm"))
        .sql`select review_redirect_target(${hashLinkToken(token)})`,
    );
    const [c2] = await tdb.admin`select clicked_at from review_requests`;
    expect(c1.clicked_at).not.toBeNull();
    expect(c2.clicked_at).toEqual(c1.clicked_at);
    const none = await db.execute(
      (await import("drizzle-orm"))
        .sql`select review_redirect_target(${"0".repeat(64)}) as t`,
    );
    expect(Array.from(none)[0]).toMatchObject({ t: null });
  });

  it("SPEC-2-07-I2 requests of tenant A are invisible to tenant B", async () => {
    await clear();
    await settings(IDS.tenantA);
    await tdb.admin`insert into review_requests (tenant_id, contact_id, channel) values (${IDS.tenantA}, ${a.contactId}, 'sms')`;
    const { sql } = await import("drizzle-orm");
    const seen = await withTenant(
      sys(IDS.tenantB),
      (tx) => tx.execute(sql`select id from review_requests`),
      {
        db,
      },
    );
    expect(Array.from(seen)).toHaveLength(0);
    const [mine] =
      await tdb.admin`select count(*)::int as n from review_requests`;
    expect(mine.n).toBe(1);
    void b;
  });

  it("SPEC-2-07-A5 no send path reads a rating, sentiment or score", () => {
    for (const f of ["auto.ts", "send.ts"]) {
      const src = readFileSync(`src/server/reviews/${f}`, "utf8")
        .split("\n")
        .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
        .join("\n");
      expect(src).not.toMatch(/averageRating|rating|sentiment|stars?\b|nps/i);
    }
  });
});
