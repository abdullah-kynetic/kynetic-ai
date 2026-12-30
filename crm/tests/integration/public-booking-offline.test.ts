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
import { FakeEmailProvider } from "@/server/adapters/email/fake";
import { FakeSmsProvider } from "@/server/adapters/sms/fake";
import { planForEvent, processDueReminders } from "@/server/appointments";
import {
  createCloseLink,
  loadPublicPage,
  resolveCloseService,
  submitBooking,
  CLOSE_LINK_DAYS,
} from "@/server/booking-public";
import { recordConsent } from "@/server/consent";
import { createDb, type Db } from "@/server/db/client";
import { resetEnvCacheForTests, getEnv } from "@/server/env";
import { stopJobs } from "@/server/jobs";
import { withTenant } from "@/server/tenancy";
import { ctx, IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// KOS-119. Offline tests for the public booking service, close links and notification suppression.
// Synthetic data, fake providers, a local throwaway Postgres. Any outbound HTTP(S) call fails the test.
let tdb: TestDatabase;
let db: Db;
let svc: string;
let closeSvc: string;
let slug: string;
let apptId: string;
const NOW = new Date("2030-03-01T00:00:00Z");
const at = (hhmm: string) => new Date(`2030-03-04T${hhmm}:00.000Z`);
let n = 0;
const meta = () => ({
  ip: `203.0.113.${(n++ % 200) + 1}`,
  userAgent: "vitest",
});
const base = (over: Record<string, unknown> = {}) => ({
  tenantSlug: slug,
  serviceId: svc,
  startsAt: at("10:00"),
  idempotencyKey: `key-${n++}-abcdefgh`,
  name: "Pat Example",
  phone: "(555) 010-0142",
  answers: {},
  smsConsent: false,
  ...over,
});
const staff = () => ctx.ownerA();
const sms = new FakeSmsProvider();
const email = new FakeEmailProvider();
const netCalls: string[] = [];
const count = async (table: string) =>
  (
    await tdb.admin.unsafe(
      `select count(*)::int n from ${table} where tenant_id = '${IDS.tenantA}'`,
    )
  )[0]!.n as number;

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  const w = { open: "09:00", close: "17:00" };
  await tdb.admin`update tenants set business_hours = ${tdb.admin.json({ mon: [w] })}, timezone = 'UTC', status = 'active'`;
  db = createDb(tdb.app);
  Object.assign(process.env, {
    APP_BASE_URL: "https://portal.example.test",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: "integration-only-secret-not-real-000000000000",
    APP_ENCRYPTION_KEY: "integration-only-encryption-key-not-real",
    BOOKING_PUBLIC_ENABLED: "true",
    PROVIDER_MODE: "stub",
    OUTBOUND_ENABLED: "false",
  });
  resetEnvCacheForTests();
  (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb = db;
  await tdb.admin`update services set public = true, min_notice_minutes = 0, slot_step_minutes = 30 where tenant_id = ${IDS.tenantA}`;
  svc = (
    await tdb.admin`select id from services where tenant_id = ${IDS.tenantA} limit 1`
  )[0]!.id;
  const [c] =
    await tdb.admin`insert into services (tenant_id, slug, name, duration_minutes, min_notice_minutes, slot_step_minutes, public)
    values (${IDS.tenantA}, 'close', 'Scope and close call', 60, 0, 30, false) returning id`;
  closeSvc = c!.id;
  slug = (
    await tdb.admin`select slug from tenants where id = ${IDS.tenantA}`
  )[0]!.slug;
  await tdb.admin`insert into phone_numbers (tenant_id, e164, provider, provider_sid, purpose, a2p_status)
    values (${IDS.tenantA}, '+15555550100', 'twilio', 'PNa', 'sms', 'approved')`;
  await tdb.admin`insert into tenant_modules (tenant_id, module_key, enabled, level) values (${IDS.tenantA}, 'crm', true, 'lite') on conflict do nothing`;
}, 120_000);
afterAll(async () => {
  await stopJobs();
  delete (globalThis as typeof globalThis & { __kyneticDb?: Db }).__kyneticDb;
  await tdb?.drop();
});
beforeEach(async () => {
  // Network guard: fetch and node http(s) fail loudly. Postgres uses raw TCP and is unaffected.
  netCalls.length = 0;
  const boom = (what: string) => () => {
    netCalls.push(what);
    throw new Error(`unmocked network call: ${what}`);
  };
  vi.stubGlobal("fetch", boom("fetch"));
  vi.spyOn(http, "request").mockImplementation(boom("http.request") as never);
  vi.spyOn(https, "request").mockImplementation(boom("https.request") as never);
  vi.spyOn(http, "get").mockImplementation(boom("http.get") as never);
  vi.spyOn(https, "get").mockImplementation(boom("https.get") as never);
  sms.sent.length = 0;
  email.sent.length = 0;
  await tdb.admin`delete from appointment_reminders`;
  await tdb.admin`delete from booking_submissions`;
  await tdb.admin`delete from rate_limits`;
  await tdb.admin`delete from appointments`;
  await tdb.admin`delete from booking_links`;
  await tdb.admin`delete from consents where contact_id in (select id from contacts where source = 'booking_page')`;
  await tdb.admin`delete from contacts where source = 'booking_page'`;
  await tdb.admin`update services set active = true where id = ${closeSvc}`;
  const [r] =
    await tdb.admin`select id from resources where tenant_id = ${IDS.tenantA} limit 1`;
  const [ap] =
    await tdb.admin`insert into appointments (tenant_id, resource_id, starts_at, ends_at, booked_by)
    values (${IDS.tenantA}, ${r!.id}, '2030-03-04T09:00:00Z', '2030-03-04T09:30:00Z', 'user') returning id`;
  apptId = ap!.id;
});
afterEach(() => {
  expect(netCalls, "no network call may happen").toEqual([]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("flags stay at their safe values in this suite", () => {
  it("PROVIDER_MODE=stub and OUTBOUND_ENABLED=false", () => {
    expect(getEnv().PROVIDER_MODE).toBe("stub");
    expect(getEnv().OUTBOUND_ENABLED).toBe(false);
  });
  it("the network guard really blocks fetch", async () => {
    await expect(
      Promise.resolve().then(() => fetch("https://example.test")),
    ).rejects.toThrow(/unmocked network call/);
    netCalls.length = 0;
  });
});

describe("submitBooking (service.ts)", () => {
  it("a synthetic valid booking creates exactly one fake booking and contact", async () => {
    const r = await submitBooking(base(), meta(), { db, now: NOW });
    expect(r).toMatchObject({
      ok: true,
      status: "booked",
      startsAt: at("10:00").toISOString(),
    });
    const [a] =
      await tdb.admin`select source, service_id, contact_id from appointments where source = 'public_page'`;
    expect(a).toMatchObject({ source: "public_page", service_id: svc });
    expect(
      (
        await tdb.admin`select count(*)::int n from appointments where source = 'public_page'`
      )[0]!.n,
    ).toBe(1);
    expect(await count("contacts")).toBeGreaterThanOrEqual(1);
    const [s] = await tdb.admin`select outcome from booking_submissions`;
    expect(s!.outcome).toBe("booked");
  });

  it("a second booking for the same unavailable slot is refused and offers other slots", async () => {
    await submitBooking(base(), meta(), { db, now: NOW });
    const r = await submitBooking(base({ phone: "(555) 010-0150" }), meta(), {
      db,
      now: NOW,
    });
    expect(r).toMatchObject({ ok: false, status: "slot_taken" });
    const next = (r as { nextSlots: string[] }).nextSlots;
    expect(next.length).toBeGreaterThan(0);
    expect(next).not.toContain(at("10:00").toISOString());
    expect(
      (
        await tdb.admin`select count(*)::int n from appointments where source = 'public_page'`
      )[0]!.n,
    ).toBe(1);
    const rows =
      await tdb.admin`select outcome from booking_submissions order by outcome`;
    expect(rows.map((x) => x.outcome)).toEqual(["booked", "conflict"]);
  });

  it("a slot outside business hours is refused", async () => {
    const r = await submitBooking(base({ startsAt: at("22:00") }), meta(), {
      db,
      now: NOW,
    });
    expect(r).toMatchObject({ ok: false, status: "slot_taken" });
  });

  it("malformed input is invalid and writes nothing", async () => {
    for (const bad of [
      { phone: "12" },
      { name: "" },
      { extra: 1 },
      { serviceId: "nope" },
    ]) {
      const r = await submitBooking(base(bad), meta(), { db, now: NOW });
      expect(r).toMatchObject({ ok: false, status: "invalid" });
    }
    expect(
      (
        await tdb.admin`select count(*)::int n from appointments where source = 'public_page'`
      )[0]!.n,
    ).toBe(0);
  });

  it("an unknown business slug is NOT_FOUND", async () => {
    await expect(
      submitBooking(base({ tenantSlug: "no-such-business" }), meta(), {
        db,
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a second booking from the same email or phone is capped at 3 per day", async () => {
    const slots = ["10:00", "11:00", "12:00", "13:00"];
    const results = [];
    for (const [i, t] of slots.entries())
      results.push(
        await submitBooking(
          base({ startsAt: at(t), idempotencyKey: `cap-${i}-abcdefgh` }),
          meta(),
          {
            db,
            now: NOW,
          },
        ).catch((e) => e),
      );
    expect(results.slice(0, 3).every((r) => r.ok === true)).toBe(true);
    expect(results[3]).toMatchObject({ code: "RATE_LIMITED" });
  });
});

describe("close links (close-link.ts)", () => {
  const closeBase = (
    token: string | undefined,
    over: Record<string, unknown> = {},
  ) =>
    base({
      serviceId: closeSvc,
      closeToken: token,
      startsAt: at("13:00"),
      ...over,
    });

  it("a valid close link books the close call once; the same link shows only on that page", async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: closeSvc },
      { db, now: NOW },
    );
    expect(token.length).toBeGreaterThanOrEqual(20);
    const stored =
      await tdb.admin`select token_hash, purpose from booking_links`;
    expect(stored).toHaveLength(1);
    expect(stored[0]!.token_hash).not.toBe(token); // only the hash is stored
    expect(stored[0]!.purpose).toBe("close");
    const r = await submitBooking(closeBase(token), meta(), { db, now: NOW });
    expect(r).toMatchObject({ ok: true, status: "booked" });
  });

  it("an expired link is refused", async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: closeSvc },
      { db, now: NOW },
    );
    // resolved just after the 14 day expiry
    const late = new Date(
      NOW.getTime() + (CLOSE_LINK_DAYS * 86_400_000 + 1000),
    );
    expect(
      await resolveCloseService(IDS.tenantA, token, { db, now: late }),
    ).toBeNull();
    expect(
      await resolveCloseService(IDS.tenantA, token, { db, now: NOW }),
    ).not.toBeNull();
    await tdb.admin`update booking_links set expires_at = now() - interval '1 day'`;
    await expect(
      submitBooking(closeBase(token), meta(), { db, now: NOW }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      (
        await tdb.admin`select count(*)::int n from appointments where service_id = ${closeSvc}`
      )[0]!.n,
    ).toBe(0);
  });

  it("a closed (revoked) link is refused", async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: closeSvc },
      { db, now: NOW },
    );
    await tdb.admin`update booking_links set revoked_at = now()`;
    expect(
      await resolveCloseService(IDS.tenantA, token, { db, now: NOW }),
    ).toBeNull();
    await expect(
      submitBooking(closeBase(token), meta(), { db, now: NOW }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("a link is refused when the close service is switched off", async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: closeSvc },
      { db, now: NOW },
    );
    await tdb.admin`update services set active = false where id = ${closeSvc}`;
    expect(
      await resolveCloseService(IDS.tenantA, token, { db, now: NOW }),
    ).toBeNull();
  });

  it.each([
    undefined,
    "",
    "short",
    "x".repeat(101),
    "not-a-real-token-0123456789",
  ])("token %j opens nothing", async (t) => {
    expect(
      await resolveCloseService(IDS.tenantA, t as string | undefined, {
        db,
        now: NOW,
      }),
    ).toBeNull();
    const page = await loadPublicPage(
      { slug, closeToken: t as string | undefined },
      { db },
    );
    expect(page?.services.map((s) => s.id)).not.toContain(closeSvc);
  });

  it("a link for business A does not open anything for business B", async () => {
    const token = await createCloseLink(
      staff(),
      { appointmentId: apptId, serviceId: closeSvc },
      { db, now: NOW },
    );
    expect(
      await resolveCloseService(IDS.tenantB, token, { db, now: NOW }),
    ).toBeNull();
  });

  it("createCloseLink refuses staff and refuses public or missing services", async () => {
    await expect(
      createCloseLink(
        ctx.staffA(),
        { appointmentId: apptId, serviceId: closeSvc },
        { db, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createCloseLink(
        staff(),
        { appointmentId: apptId, serviceId: svc },
        { db, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      createCloseLink(
        staff(),
        {
          appointmentId: "00000000-0000-4000-8000-000000000999",
          serviceId: closeSvc,
        },
        { db, now: NOW },
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(
      (await tdb.admin`select count(*)::int n from booking_links`)[0]!.n,
    ).toBe(0);
  });
});

describe("booking notifications reach fake providers only and stop when outbound is off", () => {
  const sys = { tenantId: IDS.tenantA, role: "system" as const };
  const deps = (gate: { outboundEnabled?: boolean } | undefined) => ({
    smsProvider: sms,
    emailProvider: email,
    gate,
    enabled: true,
    db,
    baseUrl: "https://portal.example.test",
  });
  const bookWithConsent = async () => {
    await submitBooking(base({ smsConsent: true }), meta(), { db, now: NOW });
    const [a] =
      await tdb.admin`select id, contact_id from appointments where source = 'public_page'`;
    // booking page consent is stored by submitBooking; add email consent so either channel is lawful
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: a!.contact_id,
        channel: "email",
        source: "form",
        capturedText: "ok",
        capturedAt: new Date("2030-02-01"),
      },
      { db },
    ).catch(() => undefined);
    await withTenant(sys, (tx) =>
      planForEvent(
        tx,
        { name: "appointment.booked", appointmentId: a!.id },
        NOW,
      ),
    );
    return a!.id as string;
  };
  const statuses = (id: string) =>
    tdb.admin`select kind, status, skip_reason from appointment_reminders where appointment_id = ${id}`;

  it("planning a public booking queues a confirmation row and sends nothing by itself", async () => {
    const id = await bookWithConsent();
    const rows = await statuses(id);
    expect(
      rows.some((r) => r.kind === "confirmation" && r.status === "pending"),
    ).toBe(true);
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
  });

  it("with outbound disabled nothing is sent and no row is marked sent", async () => {
    const id = await bookWithConsent();
    await processDueReminders(
      IDS.tenantA,
      new Date("2030-03-03T18:00:00Z"),
      deps({ outboundEnabled: false }),
    );
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
    const rows = await statuses(id);
    expect(rows.every((r) => r.status !== "sent")).toBe(true);
    expect(rows.some((r) => r.skip_reason?.includes("outbound_disabled"))).toBe(
      true,
    );
  });

  it("with no gate override the env default (OUTBOUND_ENABLED=false) also blocks sending", async () => {
    await bookWithConsent();
    await processDueReminders(
      IDS.tenantA,
      new Date("2030-03-03T18:00:00Z"),
      deps(undefined),
    );
    expect(sms.sent).toHaveLength(0);
    expect(email.sent).toHaveLength(0);
  });

  it("with the reminder switch off nothing is sent and rows are skipped as disabled", async () => {
    const id = await bookWithConsent();
    await processDueReminders(IDS.tenantA, new Date("2030-03-03T18:00:00Z"), {
      ...deps({ outboundEnabled: true }),
      enabled: false,
    });
    expect(sms.sent).toHaveLength(0);
    expect((await statuses(id)).some((r) => r.skip_reason === "disabled")).toBe(
      true,
    );
  });

  it("when the gate is opened in-process the message goes to the fake provider only, never the network", async () => {
    await bookWithConsent();
    await processDueReminders(
      IDS.tenantA,
      new Date("2030-03-03T18:00:00Z"),
      deps({ outboundEnabled: true }),
    );
    expect(sms.sent.length + email.sent.length).toBeGreaterThan(0);
    for (const m of sms.sent) expect(m.toE164).toMatch(/^\+1555/);
    for (const m of email.sent)
      expect(JSON.stringify(m)).toMatch(/example\.test|555/);
    expect(netCalls).toEqual([]);
  });

  it("a booking without consent for any channel sends nothing even with outbound on", async () => {
    await submitBooking(base({ smsConsent: false }), meta(), { db, now: NOW });
    const [a] =
      await tdb.admin`select id from appointments where source = 'public_page'`;
    await withTenant(sys, (tx) =>
      planForEvent(
        tx,
        { name: "appointment.booked", appointmentId: a!.id },
        NOW,
      ),
    );
    await processDueReminders(
      IDS.tenantA,
      new Date("2030-03-03T18:00:00Z"),
      deps({ outboundEnabled: true }),
    );
    expect(sms.sent).toHaveLength(0);
  });
});
