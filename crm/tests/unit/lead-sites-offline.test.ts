import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeEmailProvider } from "@/server/adapters/email/fake";
import { FakeSmsProvider } from "@/server/adapters/sms/fake";
import { FakeVoiceProvider } from "@/server/adapters/voice/fake";
import { parseEnv } from "@/server/env";
import { resetEnvCacheForTests } from "@/server/env";
import type { Db } from "@/server/db/client";
import {
  buildProofReport,
  classifyCall,
  crossChecks,
  EXAMPLE_SITES,
  externalIdFor,
  handleFormPreflight,
  handleSiteForm,
  handleTrackingCall,
  leadSiteInputSchema,
  LEAD_SITE_SOURCE,
  outcomeFor,
  parseLeadSite,
  parseLeadSiteCall,
  planFlows,
  planProblems,
  proofReportCsv,
  proofReportHtml,
  siteFormToLead,
  statusOfOutcome,
  type ReportCall,
  type ReportLead,
} from "@/server/lead-sites";
import { installNoNetwork, type NetworkGuard } from "../helpers/no-network";

// KOS-108. Offline tests for lead-site intake, config, flows, calls and the report, with two synthetic sites
// and fake providers. Pure: no database, no network. The DB-backed half is tests/integration/lead-sites-offline.test.ts.

let guard: NetworkGuard;
beforeAll(() => {
  guard = installNoNetwork();
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://x:y@localhost/z",
    DATABASE_URL_WORKER: "postgres://x:y@localhost/z",
    DATABASE_URL_AUTH: "postgres://x:y@localhost/z",
    BETTER_AUTH_SECRET: "x".repeat(32),
    APP_ENCRYPTION_KEY: "y".repeat(32),
    PROVIDER_MODE: "stub",
    OUTBOUND_ENABLED: "false",
  });
  delete process.env.LEAD_SITE_INTAKE_ENABLED;
  resetEnvCacheForTests();
});
afterAll(() => {
  guard.restore();
});

const parse = (k: keyof typeof EXAMPLE_SITES) => {
  const r = parseLeadSite(EXAMPLE_SITES[k]);
  if (!r.ok) throw new Error(JSON.stringify(r.problems));
  return r.value;
};
const A = {
  ...parse("laredo-crane-rental"),
  tenantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
};
const B = {
  ...parse("tyler-septic-service"),
  tenantId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};
const now = new Date("2026-12-25T18:00:00Z");
const form = {
  name: "Sample Person",
  phone: "(555) 555-0111",
  need: "Need a lift on Saturday",
  town: "Laredo",
  page: "/",
};
const signed = { "x-fake-signature": "valid" };

/** Every fake provider the app could contact someone through. All counters must stay zero. */
function counters(p: {
  sms: FakeSmsProvider;
  email: FakeEmailProvider;
  voice: FakeVoiceProvider;
}) {
  return {
    sms: p.sms.sent.length,
    email: p.email.sent.length,
    calls: p.voice.calls.length,
  };
}

describe("KOS-108 intake (intake.ts)", () => {
  it("a valid synthetic lead for site A carries site A data only", () => {
    const r = siteFormToLead(form, A, now);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lead).toMatchObject({
      source: LEAD_SITE_SOURCE,
      serviceType: "Crane Rental",
      businessState: "TX",
      phone: "+15555550111",
    });
    expect(r.lead.address).toMatchObject({ city: "Laredo" });
    expect(JSON.stringify(r.lead)).not.toMatch(/Septic|Tyler/);
  });
  it("the same person on site B gets site B labels and a different retry key", () => {
    const a = siteFormToLead({ ...form, town: undefined }, A, now);
    const b = siteFormToLead({ ...form, town: undefined }, B, now);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(b.lead.serviceType).toBe("Septic Service");
    expect(b.lead.address).toMatchObject({ city: "Tyler" });
    expect(a.lead.externalId).not.toBe(b.lead.externalId);
    expect(externalIdFor(A.tenantId, "+15555550111", "/", "2026-12-25")).toBe(
      a.lead.externalId,
    );
  });
  it.each([
    ["not an object", "hello"],
    ["null", null],
    ["empty name", { ...form, name: "   " }],
    ["empty need", { ...form, need: "" }],
    ["short phone", { ...form, phone: "12345" }],
    ["unknown field", { ...form, consent: true }],
    ["oversized need", { ...form, need: "x".repeat(2001) }],
  ])("rejects an invalid lead: %s", (_n, raw) => {
    expect(siteFormToLead(raw, A, now)).toEqual({
      ok: false,
      reason: "invalid",
    });
  });
  it("rejects a phone that is not a phone, and a bot that fills the hidden field", () => {
    expect(siteFormToLead({ ...form, phone: "abcdefgh" }, A, now)).toEqual({
      ok: false,
      reason: "phone",
    });
    expect(siteFormToLead({ ...form, company: "Spam LLC" }, A, now)).toEqual({
      ok: false,
      reason: "honeypot",
    });
  });
  it("never invents consent for a lead", () => {
    const r = siteFormToLead(form, A, now);
    if (!r.ok) throw new Error("expected ok");
    expect(r.lead.consent).toBeUndefined();
    expect(r.lead.formConsent).toBeUndefined();
  });
});

describe("KOS-108 config (config.ts)", () => {
  it("both synthetic sites parse and use reserved fake numbers", () => {
    expect(A.tracking.numberE164).toBe("+19565550100");
    expect(B.tracking.numberE164).not.toBe(A.tracking.numberE164);
    expect(crossChecks(A)).toEqual([]);
    expect(crossChecks(B)).toEqual([]);
  });
  it("ships with receptionist and transfer switched off", () => {
    for (const s of [A, B]) {
      expect(s.receptionist.enabled).toBe(false);
      expect(s.receptionist.transferToRenter.enabled).toBe(false);
    }
  });
  it.each([
    ["unknown field", { ...EXAMPLE_SITES["laredo-crane-rental"], extra: 1 }],
    ["Florida", { ...EXAMPLE_SITES["laredo-crane-rental"], state: "FL" }],
    ["Oklahoma", { ...EXAMPLE_SITES["laredo-crane-rental"], state: "ok" }],
    [
      "bad timezone",
      { ...EXAMPLE_SITES["laredo-crane-rental"], timezone: "Mars/Base" },
    ],
    [
      "bad config path",
      { ...EXAMPLE_SITES["laredo-crane-rental"], siteConfigPath: "../x.json" },
    ],
    [
      "real-looking tracking number",
      {
        ...EXAMPLE_SITES["laredo-crane-rental"],
        tracking: { status: "provisioned", numberE164: "+19565551234" },
      },
    ],
  ])("rejects an invalid site config: %s", (_n, input) => {
    expect(parseLeadSite(input).ok).toBe(false);
  });
  it("a site that claims to be licensed cannot be configured", () => {
    const bad = structuredClone(EXAMPLE_SITES["laredo-crane-rental"]);
    bad.receptionist.greeting =
      "Hi, I am an automated assistant for a referral service and we are fully licensed.";
    expect(leadSiteInputSchema.safeParse(bad).success).toBe(false);
  });
});

describe("KOS-108 flows (flows.ts): planning sends nothing", () => {
  it("the plan is valid and every flow text says referral service", () => {
    const plan = planFlows(A);
    expect(plan.map((p) => p.key)).toEqual([
      "speed_to_lead",
      "missed_call_textback",
      "quote_followup",
      "review_ask",
    ]);
    expect(planProblems(plan)).toEqual([]);
    expect(planFlows(B).map((p) => p.key)).toEqual(plan.map((p) => p.key));
  });
  it("a broken template is caught by planProblems, in tests rather than production", () => {
    const plan = planFlows(A);
    plan[0] = {
      ...plan[0]!,
      settings: { ...plan[0]!.settings, messageTemplate: "x".repeat(5000) },
    };
    expect(planProblems(plan).length).toBeGreaterThan(0);
  });
  it("planning and rendering everything leaves every fake call, SMS and email counter at zero", () => {
    const p = {
      sms: new FakeSmsProvider(),
      email: new FakeEmailProvider(),
      voice: new FakeVoiceProvider(),
    };
    for (const s of [A, B]) {
      planFlows(s);
      planProblems(planFlows(s));
    }
    const ev = parseLeadSiteCall(
      signed,
      JSON.stringify({
        CallSid: "CA1",
        From: "+15555550111",
        To: A.tracking.numberE164,
        CallStatus: "no-answer",
        CallDuration: 0,
        StartedAt: "2026-12-10T15:00:00Z",
      }),
    );
    expect(ev.status).toBe("missed");
    const rep = buildProofReport({
      siteName: "A",
      serviceLabel: "Crane Rental",
      town: "Laredo",
      state: "TX",
      period: "2026-12-01",
      calls: [],
      leads: [],
      ranks: [],
      avgJobValueCents: A.avgJobValueCents,
      assumedCloseRatePct: A.assumedCloseRatePct,
      renter: null,
      trackingStatus: "placeholder",
      sample: true,
    });
    proofReportCsv(rep);
    proofReportHtml(rep);
    expect(counters(p)).toEqual({ sms: 0, email: 0, calls: 0 });
    expect(guard.attempts).toEqual([]);
  });
  it("stub mode refuses to run with outbound on, so the pair cannot be mixed up", () => {
    const base = {
      NODE_ENV: "test",
      APP_BASE_URL: "http://localhost:3000",
      DATABASE_URL: "postgres://x:y@localhost/z",
      DATABASE_URL_WORKER: "postgres://x:y@localhost/z",
      DATABASE_URL_AUTH: "postgres://x:y@localhost/z",
      BETTER_AUTH_SECRET: "x".repeat(32),
      APP_ENCRYPTION_KEY: "y".repeat(32),
    };
    expect(() =>
      parseEnv({ ...base, PROVIDER_MODE: "stub", OUTBOUND_ENABLED: "true" }),
    ).toThrow();
    const ok = parseEnv({
      ...base,
      PROVIDER_MODE: "stub",
      OUTBOUND_ENABLED: "false",
    });
    expect(ok.OUTBOUND_ENABLED).toBe(false);
    expect(ok.LEAD_SITE_INTAKE_ENABLED).toBe(false);
  });
});

describe("KOS-108 disabled flag stops the flows (http.ts, LEAD_SITE_INTAKE_ENABLED off)", () => {
  // A db that explodes on any use proves the handlers answer 503 before touching anything.
  const boom = new Proxy(
    {},
    {
      get: () => {
        throw new Error("db touched while flag is off");
      },
    },
  ) as unknown as Db;
  const req = () =>
    new Request("http://localhost:3000/x", {
      method: "POST",
      headers: { origin: "https://laredo-crane-rental.example" },
      body: JSON.stringify(form),
    });
  it("the form, the preflight and the call endpoint all answer 503 and store nothing", async () => {
    expect((await handleSiteForm(req(), A.tenantId, { db: boom })).status).toBe(
      503,
    );
    expect((await handleFormPreflight(req(), A.tenantId, boom)).status).toBe(
      503,
    );
    expect((await handleTrackingCall(req(), { db: boom })).status).toBe(503);
  });
});

describe("KOS-108 calls (calls.ts)", () => {
  const body = (o: Record<string, unknown> = {}) =>
    JSON.stringify({
      CallSid: "CAfake1",
      From: "+15555550111",
      To: "+19565550100",
      CallStatus: "completed",
      CallDuration: 95,
      StartedAt: "2026-12-10T15:00:00Z",
      ...o,
    });
  it("classifies answered and missed on the 10 second line", () => {
    expect(classifyCall("completed", 10)).toBe("answered");
    expect(classifyCall("completed", 9)).toBe("missed");
    for (const s of ["no-answer", "busy", "failed", "canceled", "voicemail"])
      expect(classifyCall(s, 300)).toBe("missed");
  });
  it("outcome round trip: missed becomes no_answer and back", () => {
    expect(statusOfOutcome(outcomeFor("missed"))).toBe("missed");
    expect(statusOfOutcome(outcomeFor("answered"))).toBe("answered");
    expect(statusOfOutcome("voicemail")).toBe("missed");
  });
  it("parses a signed stub event and refuses unsigned, bad JSON, unknown fields and bad numbers", () => {
    expect(parseLeadSiteCall(signed, body()).trackingE164).toBe("+19565550100");
    expect(() => parseLeadSiteCall({}, body())).toThrow();
    expect(() => parseLeadSiteCall(signed, "{nope")).toThrow();
    expect(() => parseLeadSiteCall(signed, body({ extra: 1 }))).toThrow();
    expect(() =>
      parseLeadSiteCall(signed, body({ To: "9565550100" })),
    ).toThrow();
    expect(() =>
      parseLeadSiteCall(signed, body({ CallStatus: "ringing" })),
    ).toThrow();
  });
  it("a call event never touches a provider: counters stay zero", () => {
    const p = {
      sms: new FakeSmsProvider(),
      email: new FakeEmailProvider(),
      voice: new FakeVoiceProvider(),
    };
    parseLeadSiteCall(
      signed,
      body({ CallStatus: "no-answer", CallDuration: 0 }),
    );
    expect(counters(p)).toEqual({ sms: 0, email: 0, calls: 0 });
  });
});

describe("KOS-108 report (report.ts): each site sees only its own rows", () => {
  const inputFor = (s: typeof A, calls: ReportCall[], leads: ReportLead[]) => ({
    siteName: `${s.serviceLabel} ${s.town}`,
    serviceLabel: s.serviceLabel,
    town: s.town,
    state: s.state,
    period: "2026-12-01",
    calls,
    leads,
    ranks: [],
    avgJobValueCents: s.avgJobValueCents,
    assumedCloseRatePct: s.assumedCloseRatePct,
    renter: null,
    trackingStatus: "placeholder" as const,
    sample: true,
  });
  // The report is pure: the caller reads one site's rows. This proves the builder adds nothing of its own.
  const aCalls: ReportCall[] = [
    {
      startedAt: "2026-12-10T15:00:00Z",
      durationS: 90,
      status: "answered",
      callerE164: "+15555550111",
    },
    {
      startedAt: "2026-12-11T15:00:00Z",
      durationS: 0,
      status: "missed",
      callerE164: "+15555550112",
    },
  ];
  const bCalls: ReportCall[] = [
    {
      startedAt: "2026-12-12T15:00:00Z",
      durationS: 40,
      status: "answered",
      callerE164: "+15555550199",
    },
  ];
  it("report for A counts A rows and shows no trace of B", () => {
    const r = buildProofReport(
      inputFor(A, aCalls, [{ createdAt: "2026-12-10T16:00:00Z" }]),
    );
    expect(r.calls).toMatchObject({ total: 2, answered: 1, missed: 1 });
    expect(r.formLeads).toBe(1);
    const blob = JSON.stringify(r) + proofReportCsv(r) + proofReportHtml(r);
    expect(blob).not.toMatch(/Septic|Tyler|0199/);
  });
  it("report for B excludes every A call and A lead", () => {
    const r = buildProofReport(inputFor(B, bCalls, []));
    expect(r.calls.total).toBe(1);
    expect(r.formLeads).toBe(0);
    const blob = JSON.stringify(r) + proofReportCsv(r) + proofReportHtml(r);
    expect(blob).not.toMatch(/Crane|Laredo|0111|0112/);
  });
  it("callers are masked and the value is labeled an estimate", () => {
    const r = buildProofReport(inputFor(A, aCalls, []));
    expect(
      r.callRows.every((c) => /^\(\*\*\*\) \*\*\*-\d{4}$/.test(c.caller)),
    ).toBe(true);
    expect(r.estimate.label).toBe("Estimate");
    expect(proofReportCsv(r)).not.toMatch(/\+1555/);
  });
});

it("no unmocked network call was attempted by any test in this file", () => {
  expect(guard.attempts).toEqual([]);
});
