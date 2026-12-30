import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "@/server/db/client";
import { resetEnvCacheForTests } from "@/server/env";
import { clearSubscribers } from "@/server/events";
import { stopJobs } from "@/server/jobs";
import { clearWebhookProcessors } from "@/server/webhooks";
import { processLead } from "@/server/leads/intake";
import {
  getSmsProvider,
  sendSms,
  sendEmailToContact,
  resolveEmailProvider,
} from "@/server/messaging";
import { getVoiceProvider } from "@/server/calls/provider";
import type { FakeSmsProvider } from "@/server/adapters/sms/fake";
import type { FakeEmailProvider } from "@/server/adapters/email/fake";
import type { FakeVoiceProvider } from "@/server/adapters/voice/fake";
import {
  applyLeadSiteSetup,
  createLeadSite,
  EXAMPLE_SITES,
  handleSiteForm,
  handleTrackingCall,
  loadProofReport,
  parseLeadSite,
  proofReportCsv,
  proofReportHtml,
  recordTrackingCall,
  siteFormToLead,
} from "@/server/lead-sites";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { IDS, seedTwoTenants } from "../helpers/fixtures";
import { installNoNetwork, type NetworkGuard } from "../helpers/no-network";

// KOS-108. Two synthetic lead sites on a throwaway Postgres, fake providers, PROVIDER_MODE=stub and
// OUTBOUND_ENABLED=false. Shows: a valid lead lands under its own site only, bad input is refused, nothing
// can contact anyone, reports stay per site, and a switched-off intake flag stops the endpoints.
// Any non-loopback network call fails the test.

let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
let guard: NetworkGuard;
const platform = { userId: IDS.admin, role: "admin" as const };
const actor = {
  userId: IDS.admin,
  kyneticRole: "admin" as const,
  membership: null,
  viewAs: null,
};
const adminCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.admin,
  role: "admin" as const,
});
const parse = (k: keyof typeof EXAMPLE_SITES) => {
  const r = parseLeadSite(EXAMPLE_SITES[k]);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
};
const crane = parse("laredo-crane-rental");
const septic = parse("tyler-septic-service");
const ORIGIN_A = "https://laredo-crane-rental.example";
const ORIGIN_B = "https://tyler-septic-service.example";
let aId = "";
let bId = "";
let ip = 0;
const setEnv = (v: Record<string, string | undefined>) => {
  for (const [k, val] of Object.entries(v)) {
    if (val === undefined) delete process.env[k];
    else process.env[k] = val;
  }
  resetEnvCacheForTests();
};
const formReq = (tenantKey: string, body: unknown, origin: string) =>
  new Request(`http://localhost:3000/api/hooks/lead-site/form/${tenantKey}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      "x-forwarded-for": `203.0.113.${(ip++ % 200) + 1}`,
    },
    body: JSON.stringify(body),
  });
const good = {
  name: "Sample Person",
  phone: "(555) 555-0142",
  need: "Need a lift on Saturday",
  town: "Laredo",
  page: "/",
};
const events = (tenantId: string) =>
  tdb.admin`select id, payload from webhook_events where tenant_id = ${tenantId} and source = 'lead_webhook'`;
const siteContacts = (tenantId: string) =>
  tdb.admin`select id, source from contacts where tenant_id = ${tenantId} and source = 'lead_site'`;

function providers() {
  return {
    sms: getSmsProvider() as FakeSmsProvider,
    email: resolveEmailProvider() as FakeEmailProvider,
    voice: getVoiceProvider("elevenlabs") as FakeVoiceProvider,
  };
}
const zero = () => {
  const p = providers();
  return {
    sms: p.sms.sent.length,
    email: p.email.sent.length,
    calls: p.voice.calls.length,
  };
};

beforeAll(async () => {
  guard = installNoNetwork();
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    BETTER_AUTH_SECRET: "x".repeat(32),
    APP_ENCRYPTION_KEY: "y".repeat(32),
    PROVIDER_MODE: "stub",
    OUTBOUND_ENABLED: "false",
  });
  delete process.env.LEAD_SITE_INTAKE_ENABLED;
  resetEnvCacheForTests();
  clearSubscribers();
  clearWebhookProcessors();
  aId = (
    await createLeadSite(
      platform,
      {
        ownerEmail: "kos108-owner-crane@example.test",
        site: EXAMPLE_SITES["laredo-crane-rental"],
        isSample: true,
      },
      { db },
    )
  ).tenantId;
  bId = (
    await createLeadSite(
      platform,
      {
        ownerEmail: "kos108-owner-septic@example.test",
        site: EXAMPLE_SITES["tyler-septic-service"],
        isSample: true,
      },
      { db },
    )
  ).tenantId;
  // Flows switched on for both sites, as in stub setup. They record intent only.
  await applyLeadSiteSetup(adminCtx(aId), actor, crane, db);
  await applyLeadSiteSetup(adminCtx(bId), actor, septic, db);
});
afterAll(async () => {
  guard?.restore();
  await stopJobs();
  await tdb?.drop();
});

describe("KOS-108 flag off: the flows are stopped", () => {
  it("with LEAD_SITE_INTAKE_ENABLED off the form and the call endpoint answer 503 and store nothing", async () => {
    const r = await handleSiteForm(formReq(aId, good, ORIGIN_A), aId, { db });
    expect(r.status).toBe(503);
    const c = await handleTrackingCall(
      new Request("http://localhost:3000/api/hooks/lead-site/call", {
        method: "POST",
        body: "{}",
      }),
      { db },
    );
    expect(c.status).toBe(503);
    expect(await events(aId)).toHaveLength(0);
    expect(await events(bId)).toHaveLength(0);
  });
});

describe("KOS-108 intake isolation (flag on)", () => {
  beforeAll(() => setEnv({ LEAD_SITE_INTAKE_ENABLED: "true" }));

  it("a valid synthetic lead for site A is stored under site A only", async () => {
    const r = await handleSiteForm(formReq(aId, good, ORIGIN_A), aId, { db });
    expect(r.status).toBe(200);
    const a = await events(aId);
    expect(a).toHaveLength(1);
    expect(a[0]?.payload).toMatchObject({
      source: "lead_site",
      phone: "+15555550142",
      serviceType: "Crane Rental",
    });
    expect(await events(bId)).toHaveLength(0);
    for (const t of [IDS.tenantA, IDS.tenantB])
      expect(await events(t)).toHaveLength(0);

    // Turn the stored event into a contact the way the worker would, then check where it landed.
    const lead = siteFormToLead(good, { ...crane, tenantId: aId }, new Date());
    if (!lead.ok) throw new Error("expected ok");
    await processLead(
      aId,
      {
        ...lead.lead,
        externalId: String(
          (a[0]!.payload as { externalId: string }).externalId,
        ),
      },
      String(a[0]!.id),
      { db: workerDb },
    );
    expect(await siteContacts(aId)).toHaveLength(1);
    expect(await siteContacts(bId)).toHaveLength(0);
    expect(await siteContacts(IDS.tenantA)).toHaveLength(0);
    expect(await siteContacts(IDS.tenantB)).toHaveLength(0);
  });

  it("a lead for site B is stored under site B only", async () => {
    const r = await handleSiteForm(
      formReq(
        bId,
        { ...good, phone: "(555) 555-0177", town: "Tyler" },
        ORIGIN_B,
      ),
      bId,
      { db },
    );
    expect(r.status).toBe(200);
    expect(await events(bId)).toHaveLength(1);
    expect(await events(aId)).toHaveLength(1);
  });

  it("an invalid lead is rejected and nothing is stored", async () => {
    const before = [(await events(aId)).length, (await events(bId)).length];
    for (const bad of [
      { ...good, phone: "abc" },
      { ...good, need: "" },
      { ...good, extra: 1 },
      { ...good, company: "spam" },
    ]) {
      const r = await handleSiteForm(formReq(aId, bad, ORIGIN_A), aId, { db });
      expect([200, 400]).toContain(r.status); // the bot gets a quiet 200, the rest a 400
      if (!("company" in bad)) expect(r.status).toBe(400);
    }
    expect([(await events(aId)).length, (await events(bId)).length]).toEqual(
      before,
    );
  });

  it("site B's origin cannot post to site A, and site A's cannot post to B", async () => {
    expect(
      (await handleSiteForm(formReq(aId, good, ORIGIN_B), aId, { db })).status,
    ).toBe(404);
    expect(
      (await handleSiteForm(formReq(bId, good, ORIGIN_A), bId, { db })).status,
    ).toBe(404);
    expect(await events(aId)).toHaveLength(1);
    expect(await events(bId)).toHaveLength(1);
  });

  it("a call to site A's tracking number is recorded for A and refused for B", async () => {
    const ev = {
      providerCallId: "CA-KOS108-1",
      callerE164: "+15555550111",
      trackingE164: crane.tracking.numberE164!,
      startedAt: new Date("2026-12-10T15:00:00Z"),
      durationS: 0,
      status: "missed" as const,
    };
    expect((await recordTrackingCall(aId, ev, { db })).status).toBe("missed");
    await expect(
      recordTrackingCall(bId, { ...ev, providerCallId: "CA-KOS108-2" }, { db }),
    ).rejects.toThrow();
    const [a] =
      await tdb.admin`select count(*)::int as n from calls where tenant_id = ${aId} and provider_call_id like 'CA-KOS108-%'`;
    const [b] =
      await tdb.admin`select count(*)::int as n from calls where tenant_id = ${bId} and provider_call_id like 'CA-KOS108-%'`;
    expect([a?.n, b?.n]).toEqual([1, 0]);
  });
});

describe("KOS-108 reports exclude other sites", () => {
  it("A's report has A's lead and call, B's report has neither", async () => {
    const a = await loadProofReport(adminCtx(aId), "2026-12-01", { db });
    const b = await loadProofReport(adminCtx(bId), "2026-12-01", { db });
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.calls).toMatchObject({ total: 1, missed: 1 });
    expect(b!.calls.total).toBe(0);
    expect(b!.siteName).toBe("Septic Service Tyler");
    const blob = JSON.stringify(a) + proofReportCsv(a!) + proofReportHtml(a!);
    expect(blob).not.toMatch(/Septic|Tyler/);
    const bBlob = JSON.stringify(b) + proofReportCsv(b!) + proofReportHtml(b!);
    expect(bBlob).not.toMatch(/Crane|Laredo|0111/);
  });
  it("the lead counted in A is not counted in B or in a fixture tenant", async () => {
    const [a] =
      await tdb.admin`select count(*)::int as n from contacts where tenant_id = ${aId} and source = 'lead_site'`;
    const [b] =
      await tdb.admin`select count(*)::int as n from contacts where tenant_id = ${bId} and source = 'lead_site'`;
    expect([a?.n, b?.n]).toEqual([1, 0]);
    const other = await loadProofReport(
      { tenantId: IDS.tenantB, userId: IDS.ownerB, role: "owner" },
      "2026-12-01",
      { db },
    );
    expect(other?.calls.total ?? 0).toBe(0);
  });
});

describe("KOS-108 nothing can contact anyone (PROVIDER_MODE=stub, OUTBOUND_ENABLED=false)", () => {
  it("after intake, calls and setup every fake call, SMS and email counter is zero", async () => {
    expect(zero()).toEqual({ sms: 0, email: 0, calls: 0 });
    for (const t of [aId, bId]) {
      const [m] =
        await tdb.admin`select count(*)::int as n from messages where tenant_id = ${t} and direction = 'outbound'`;
      const [c] =
        await tdb.admin`select count(*)::int as n from calls where tenant_id = ${t} and direction = 'outbound'`;
      expect([m?.n, c?.n]).toEqual([0, 0]);
    }
  });
  it("a direct attempt to text or email the lead is blocked by the gate and reaches no provider", async () => {
    const [contact] = await siteContacts(aId);
    const sms = await sendSms(
      adminCtx(aId),
      {
        contactId: String(contact!.id),
        module: "speed_to_lead" as never,
        body: "Test",
        idempotencyKey: "kos108-sms",
      },
      { provider: providers().sms },
    );
    expect(sms.status).toBe("blocked");
    const email = await sendEmailToContact(
      adminCtx(aId),
      {
        contactId: String(contact!.id),
        module: "speed_to_lead" as never,
        subject: "Test",
        text: "Test",
        idempotencyKey: "kos108-mail",
      } as never,
      { provider: providers().email },
    );
    expect(email.status).toBe("blocked");
    expect(zero()).toEqual({ sms: 0, email: 0, calls: 0 });
  });
  it("no unmocked network call was attempted", () => {
    expect(guard.attempts).toEqual([]);
  });
});
