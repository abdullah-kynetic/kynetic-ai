import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import http from "node:http";
import https from "node:https";
import { createDb, type Db } from "@/server/db/client";
import { contacts } from "@/server/db/schema";
import { FakeSmsProvider } from "@/server/adapters/sms/fake";
import { recordConsent, revokeConsent } from "@/server/consent";
import {
  decideMissedCall,
  processMissedCall,
  saveMissedCallSettings,
} from "@/server/missed-call/service";
import { stopJobs } from "@/server/jobs";
import { withTenant } from "@/server/tenancy";
import { ctx, IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// KOS-165. Offline tests for missed-call text-back decisions. Synthetic contacts only, the fake SMS
// provider, a stubbed scheduler. Any http(s) or fetch call fails the test. Postgres is the local
// throwaway test database, not a network service.
const netCalls: string[] = [];
const blocked = (name: string) => () => {
  netCalls.push(name);
  throw new Error(`Unmocked network call: ${name}`);
};
const realFetch = globalThis.fetch;
const realHttp = http.request;
const realHttps = https.request;

let providerSeq = 0;
class TestSmsProvider extends FakeSmsProvider {
  private readonly tag = (providerSeq += 1);
  override async send(i: Parameters<FakeSmsProvider["send"]>[0]) {
    const r = await super.send(i);
    return { providerId: `${r.providerId}_${this.tag}` };
  }
}

let tdb: TestDatabase;
let db: Db;
const sql = () => tdb.admin;
const MIDDAY = new Date("2026-10-26T18:00:00Z"); // 11:00 PDT
const gateOn = { outboundEnabled: true }; // the fake provider is used; this only opens the gate in-test
const scheduled: Array<[string, Date]> = [];

beforeAll(async () => {
  globalThis.fetch = blocked("fetch") as unknown as typeof fetch;
  http.request = blocked("http.request") as unknown as typeof http.request;
  https.request = blocked("https.request") as unknown as typeof https.request;
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  Object.assign(process.env, {
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_AUTH: tdb.authUrl,
    DATABASE_URL_WORKER: tdb.urls.worker,
    BETTER_AUTH_SECRET: "integration-only-secret-not-for-real-use",
    APP_ENCRYPTION_KEY: "integration-only-encryption-key-not-real",
  });
  db = createDb(tdb.app);
  await sql()`update phone_numbers set a2p_status = 'approved' where tenant_id in (${IDS.tenantA}, ${IDS.tenantB})`;
  await sql()`insert into tenant_modules (tenant_id, module_key, enabled) values (${IDS.tenantA}, 'missed_call_textback', true)
    on conflict (tenant_id, module_key) do update set enabled = true`;
  await saveMissedCallSettings(
    ctx.ownerA(),
    { enabled: true, delaySeconds: 30 },
    db,
  );
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  http.request = realHttp;
  https.request = realHttps;
  await stopJobs();
  await tdb?.drop();
});
afterEach(() => {
  expect(netCalls).toEqual([]);
});

let seq = 0;
async function newContact(consent: boolean) {
  seq += 1;
  const [c] = await withTenant(
    ctx.ownerA(),
    (tx) =>
      tx
        .insert(contacts)
        .values({
          tenantId: IDS.tenantA,
          firstName: `Synthetic ${seq}`,
          primaryPhoneE164: `+1555555${String(7000 + seq)}`,
          leadOrigin: "inbound_inquiry",
        })
        .returning(),
    { db },
  );
  if (consent) {
    await recordConsent(
      ctx.ownerA(),
      {
        contactId: c!.id,
        channel: "sms",
        source: "form",
        capturedText: "synthetic consent",
        capturedAt: new Date("2026-10-01T00:00:00Z"),
      },
      { db },
    );
  }
  return c!;
}
const newCall = async (
  contactId: string | null,
  at: Date,
  id: string,
  outcome = "no_answer",
  direction = "inbound",
) =>
  (
    await sql()`insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, outcome)
      values (${IDS.tenantA}, ${contactId}, 'fake', ${id}, ${direction}, ${at.toISOString()}, ${outcome}) returning id`
  )[0]!.id as string;
const decide = (callId: string) =>
  decideMissedCall(ctx.ownerA(), callId, {
    db,
    schedule: async (_t, rowId, at) => {
      scheduled.push([rowId, at]);
    },
  });
const run = (
  rowId: string,
  provider: TestSmsProvider,
  gate: { outboundEnabled?: boolean } = gateOn,
) =>
  processMissedCall(ctx.ownerA(), rowId, { db, provider, now: MIDDAY, gate });
const row = async (rowId: string) =>
  (
    await sql()`select status, skip_reason from missed_call_textbacks where id = ${rowId}`
  )[0]!;
const rowIdOf = (d: Awaited<ReturnType<typeof decide>>) =>
  (d as { rowId: string }).rowId;

describe("KOS-165 consent and opt-out", () => {
  it("a synthetic missed call from a consented contact is scheduled, then sends one filled text through the fake provider", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const d = await decide(await newCall(c.id, MIDDAY, "k165-consent"));
    expect(d).toMatchObject({
      status: "scheduled",
      scheduledFor: new Date(MIDDAY.getTime() + 30_000),
    });
    expect(scheduled.at(-1)![0]).toBe(rowIdOf(d));
    expect(provider.sent).toHaveLength(0); // nothing goes out at decide time
    expect((await run(rowIdOf(d), provider)).status).toBe("sent");
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]!.body).toMatch(
      /^Sorry we missed your call to .+\. Reply here/,
    );
    expect(provider.sent[0]!.body).not.toMatch(/[{}]/);
    expect((await row(rowIdOf(d))).status).toBe("sent");
  });

  it("a contact who opted out before the call receives nothing", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    await revokeConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: "sms",
        source: "sms_keyword",
        capturedText: "STOP",
      },
      { db },
    );
    const d = await decide(await newCall(c.id, MIDDAY, "k165-optout-before"));
    const out = d.status === "scheduled" ? await run(rowIdOf(d), provider) : d;
    expect(out.status).not.toBe("sent");
    expect(provider.sent).toHaveLength(0);
    if (d.status === "scheduled") {
      expect(await row(rowIdOf(d))).toEqual({
        status: "cancelled",
        skip_reason: "opted_out",
      });
    }
  });

  it("a contact who opts out during the delay receives nothing and the row is cancelled", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const d = await decide(await newCall(c.id, MIDDAY, "k165-optout-during"));
    await revokeConsent(
      ctx.ownerA(),
      {
        contactId: c.id,
        channel: "sms",
        source: "sms_keyword",
        capturedText: "STOP",
      },
      { db },
    );
    expect((await run(rowIdOf(d), provider)).status).toBe("cancelled");
    expect(await row(rowIdOf(d))).toEqual({
      status: "cancelled",
      skip_reason: "opted_out",
    });
    expect(provider.sent).toHaveLength(0);
  });

  it("a contact with no recorded consent is skipped with no_consent and nothing sent", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(false);
    const d = await decide(await newCall(c.id, MIDDAY, "k165-noconsent"));
    expect((await run(rowIdOf(d), provider)).status).toBe("skipped");
    expect(await row(rowIdOf(d))).toEqual({
      status: "skipped",
      skip_reason: "no_consent",
    });
    expect(provider.sent).toHaveLength(0);
  });

  it("an unknown caller is skipped as no_contact and no contact is created", async () => {
    const before =
      await sql()`select count(*)::int as n from contacts where tenant_id = ${IDS.tenantA}`;
    const callId = await newCall(null, MIDDAY, "k165-unknown");
    expect(await decide(callId)).toEqual({
      status: "skipped",
      reason: "no_contact",
    });
    const after =
      await sql()`select count(*)::int as n from contacts where tenant_id = ${IDS.tenantA}`;
    expect(after[0]!.n).toBe(before[0]!.n);
  });
});

describe("KOS-165 decisions and duplicates", () => {
  it("answered, outbound and disabled-tenant calls are skipped", async () => {
    const c = await newContact(true);
    expect(
      await decide(await newCall(c.id, MIDDAY, "k165-answered", "booked")),
    ).toEqual({
      status: "skipped",
      reason: "answered",
    });
    expect(
      await decide(
        await newCall(c.id, MIDDAY, "k165-outbound", "no_answer", "outbound"),
      ),
    ).toEqual({
      status: "skipped",
      reason: "not_inbound",
    });
    await saveMissedCallSettings(ctx.ownerA(), { enabled: false }, db);
    expect(await decide(await newCall(c.id, MIDDAY, "k165-disabled"))).toEqual({
      status: "skipped",
      reason: "disabled",
    });
    await saveMissedCallSettings(
      ctx.ownerA(),
      { enabled: true, delaySeconds: 30 },
      db,
    );
  });

  it("voicemail counts as missed", async () => {
    const c = await newContact(true);
    const d = await decide(
      await newCall(c.id, MIDDAY, "k165-voicemail", "voicemail"),
    );
    expect(d.status).toBe("scheduled");
  });

  it("the same call delivered twice creates one row and one text", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const callId = await newCall(c.id, MIDDAY, "k165-dupcall");
    const first = await decide(callId);
    expect(await decide(callId)).toEqual({
      status: "skipped",
      reason: "duplicate_call",
    });
    await run(rowIdOf(first), provider);
    expect(await decide(callId)).toEqual({
      status: "skipped",
      reason: "duplicate_call",
    });
    const rows =
      await sql()`select id from missed_call_textbacks where call_id = ${callId}`;
    expect(rows).toHaveLength(1);
    expect(provider.sent).toHaveLength(1);
  });

  it("two calls from one caller in one window yield one text", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const first = await decide(await newCall(c.id, MIDDAY, "k165-win-1"));
    const second = await decide(
      await newCall(
        c.id,
        new Date(MIDDAY.getTime() + 5 * 60_000),
        "k165-win-2",
      ),
    );
    expect(second).toEqual({ status: "skipped", reason: "already_texted" });
    await run(rowIdOf(first), provider);
    expect(provider.sent).toHaveLength(1);
  });

  it("running the delayed job twice sends once (the second run is a noop)", async () => {
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const d = await decide(await newCall(c.id, MIDDAY, "k165-rerun"));
    expect((await run(rowIdOf(d), provider)).status).toBe("sent");
    expect((await run(rowIdOf(d), provider)).status).toBe("noop");
    expect(provider.sent).toHaveLength(1);
  });

  it("a missing row is a noop", async () => {
    const provider = new TestSmsProvider();
    expect(
      (await run("00000000-0000-4000-8000-00000000dead", provider)).status,
    ).toBe("noop");
  });
});

describe("KOS-165 flags stay safe", () => {
  it("with the default gate (OUTBOUND_ENABLED unset, so false) a consented contact is blocked and nothing is sent", async () => {
    delete process.env.OUTBOUND_ENABLED;
    const provider = new TestSmsProvider();
    const c = await newContact(true);
    const d = await decide(await newCall(c.id, MIDDAY, "k165-gate-default"));
    const out = await run(rowIdOf(d), provider, {});
    expect(out.status).toBe("blocked");
    expect(out.reason).toBe("outbound_disabled");
    expect(await row(rowIdOf(d))).toEqual({
      status: "blocked",
      skip_reason: "outbound_disabled",
    });
    expect(provider.sent).toHaveLength(0);
  });

  it("the tests did not flip the flags in the environment", () => {
    expect(process.env.OUTBOUND_ENABLED).toBeUndefined();
    expect(process.env.PROVIDER_MODE ?? "stub").toBe("stub");
  });
});
