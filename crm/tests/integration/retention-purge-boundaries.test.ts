import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createDb, type Db } from "@/server/db/client";
import { setStorage } from "@/server/adapters/storage";
import { FakeStorage } from "@/server/adapters/storage/fake";
import { retentionCutoffs, runRetentionPurge } from "@/server/retention/purge";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { IDS, seedTwoTenants } from "../helpers/fixtures";

// KOS-198. Offline boundary tests for crm/src/server/retention/purge.ts.
// Synthetic data only, a throwaway local Postgres, FakeStorage, an injected clock (`now`), and a
// fetch that throws so any unmocked network call fails the test.

const NOW = new Date("2026-11-10T12:00:00Z");
const SEC = 1000;
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString();
const plus = (d: Date, ms: number) => new Date(d.getTime() + ms);

let tdb: TestDatabase;
let worker: Db;
const storage = new FakeStorage();
const enc = new TextEncoder();
const A = IDS.tenantA;
const B = IDS.tenantB;
let contactA: string;
let contactB: string;
const contactOf = (t: string) => (t === A ? contactA : contactB);

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error(
        "Unmocked network call (fetch) in an offline retention test",
      );
    }),
  );
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  worker = createDb(tdb.worker);
  setStorage(storage);
  [{ id: contactA }] =
    await tdb.admin`select id from contacts where tenant_id = ${A} limit 1`;
  [{ id: contactB }] =
    await tdb.admin`select id from contacts where tenant_id = ${B} limit 1`;
});

afterAll(async () => {
  setStorage(undefined);
  vi.unstubAllGlobals();
  await tdb?.drop();
});

// Each test starts from the same state: only the seeded rows (all stamped at real "now", which is
// after the fake clock, so none are due) plus whatever the test adds.
beforeEach(async () => {
  await tdb.admin`delete from calls where provider_call_id like 'kos198-%'`;
  await tdb.admin`delete from import_batches where file_name like 'kos198-%'`;
  await tdb.admin`delete from messages where body like 'kos198-%'`;
  await tdb.admin`delete from email_clicks where url like 'https://kos198.example.test/%'`;
  await tdb.admin`delete from consents where captured_text like 'kos198-%'`;
  await tdb.admin`update tenants set legal_hold_at = null`;
  await tdb.admin`delete from tenant_recording_policy`;
});

async function addMessage(t: string, body: string, createdAt: Date) {
  await tdb.admin`
    insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, status, created_at)
    values (${t}, ${contactOf(t)}, 'sms', 'outbound', 'alex', '+15555550100', '+15555550101', ${body}, 'sent', ${iso(createdAt)})`;
}
const messageBodies = async (t: string) =>
  (
    await tdb.admin`select body from messages where tenant_id = ${t} and body like 'kos198-%' order by body`
  ).map((r) => r.body as string);

describe("retentionCutoffs (pure, fake clock)", () => {
  it("uses calendar months for messages, consents and clicks, and 30 days for imports and webhooks", () => {
    const c = retentionCutoffs(NOW);
    expect(iso(c.messagesBefore)).toBe("2024-11-10T12:00:00.000Z");
    expect(iso(c.consentsBefore)).toBe("2021-11-10T12:00:00.000Z");
    expect(iso(c.emailClicksBefore)).toBe("2025-10-10T12:00:00.000Z");
    expect(iso(c.importsBefore)).toBe("2026-10-11T12:00:00.000Z");
    expect(iso(c.webhooksBefore)).toBe("2026-10-11T12:00:00.000Z");
  });

  it("does not mutate the clock it is given", () => {
    const now = new Date(NOW);
    retentionCutoffs(now);
    expect(iso(now)).toBe(iso(NOW));
  });
});

describe("messages: 24-month boundary", () => {
  it("keeps a row 1 s inside the window and at the exact cutoff, deletes 1 s past it", async () => {
    const cutoff = retentionCutoffs(NOW).messagesBefore;
    await addMessage(A, "kos198-msg-inside", plus(cutoff, SEC));
    await addMessage(A, "kos198-msg-exact", cutoff);
    await addMessage(A, "kos198-msg-past", plus(cutoff, -SEC));
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.messagesDeleted).toBe(1);
    expect(await messageBodies(A)).toEqual([
      "kos198-msg-exact",
      "kos198-msg-inside",
    ]);
  });

  it("is idempotent: a second run at the same clock deletes nothing and writes no new audit row", async () => {
    const cutoff = retentionCutoffs(NOW).messagesBefore;
    await addMessage(A, "kos198-msg-idem-old", plus(cutoff, -DAY));
    const first = await runRetentionPurge({ db: worker, now: NOW });
    expect(first.messagesDeleted).toBe(1);
    const [{ n: auditsBefore }] =
      await tdb.admin`select count(*)::int as n from audit_log where action like 'retention.%'`;
    const second = await runRetentionPurge({ db: worker, now: NOW });
    expect(Object.values(second).every((n) => n === 0)).toBe(true);
    const [{ n: auditsAfter }] =
      await tdb.admin`select count(*)::int as n from audit_log where action like 'retention.%'`;
    expect(auditsAfter).toBe(auditsBefore);
  });

  it("a later clock catches rows that were inside the window on the earlier run", async () => {
    const cutoff = retentionCutoffs(NOW).messagesBefore;
    await addMessage(A, "kos198-msg-ages-out", plus(cutoff, DAY));
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).messagesDeleted,
    ).toBe(0);
    expect(
      (await runRetentionPurge({ db: worker, now: plus(NOW, 2 * DAY) }))
        .messagesDeleted,
    ).toBe(1);
  });

  it("scopes deletion per tenant: identical boundary rows are handled per their own tenant only", async () => {
    const cutoff = retentionCutoffs(NOW).messagesBefore;
    for (const t of [A, B]) {
      await addMessage(t, "kos198-msg-old", plus(cutoff, -SEC));
      await addMessage(t, "kos198-msg-new", plus(cutoff, SEC));
    }
    const startedAt = iso(new Date());
    await runRetentionPurge({ db: worker, now: NOW });
    expect(await messageBodies(A)).toEqual(["kos198-msg-new"]);
    expect(await messageBodies(B)).toEqual(["kos198-msg-new"]);
    const audits = await tdb.admin`
      select tenant_id, after from audit_log
      where action = 'retention.purge' and created_at >= ${startedAt}`;
    for (const t of [A, B]) {
      const mine = audits.filter((a) => a.tenant_id === t);
      expect(mine).toHaveLength(1);
      expect(
        (mine[0]!.after as { messagesDeleted: number }).messagesDeleted,
      ).toBe(1);
    }
    expect(JSON.stringify(audits)).not.toContain("kos198-msg");
  });
});

describe("email clicks: 13-month boundary", () => {
  it("keeps the exact cutoff and newer, deletes older; other tenant unaffected", async () => {
    const cutoff = retentionCutoffs(NOW).emailClicksBefore;
    const click = (t: string, tag: string, at: Date) =>
      tdb.admin`insert into email_clicks (tenant_id, message_id, contact_id, url, user_agent_class, clicked_at)
        values (${t}, gen_random_uuid(), ${contactOf(t)}, ${"https://kos198.example.test/" + tag}, 'human', ${iso(at)})`;
    await click(A, "a-past", plus(cutoff, -SEC));
    await click(A, "a-exact", cutoff);
    await click(A, "a-inside", plus(cutoff, SEC));
    await click(B, "b-inside", plus(cutoff, SEC));
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.emailClicksDeleted).toBe(1);
    const left =
      await tdb.admin`select url from email_clicks where url like 'https://kos198.example.test/%' order by url`;
    expect(left.map((r) => r.url)).toEqual([
      "https://kos198.example.test/a-exact",
      "https://kos198.example.test/a-inside",
      "https://kos198.example.test/b-inside",
    ]);
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).emailClicksDeleted,
    ).toBe(0);
  });
});

describe("consents: only revoked rows past 60 months are deleted", () => {
  async function consent(
    t: string,
    tag: string,
    revokedAt: Date | null,
    kind = "express_written",
  ) {
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_text, captured_at, revoked_at)
      values (${t}, ${contactOf(t)}, 'email', ${kind}, 'form', ${"kos198-" + tag}, ${iso(plus(NOW, -3000 * DAY))}, ${revokedAt ? iso(revokedAt) : null})`;
  }
  it("boundary at revoked_at = cutoff keeps, 1 s earlier deletes, active grants are never deleted", async () => {
    const cutoff = retentionCutoffs(NOW).consentsBefore;
    await consent(A, "revoked-past", plus(cutoff, -SEC));
    await consent(A, "revoked-exact", cutoff);
    await consent(A, "revoked-inside", plus(cutoff, SEC));
    await consent(A, "active-ancient", null);
    await consent(B, "b-revoked-past", plus(cutoff, -SEC));
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.consentsDeleted).toBe(2); // one per tenant
    const left =
      await tdb.admin`select captured_text from consents where captured_text like 'kos198-%' order by captured_text`;
    expect(left.map((r) => r.captured_text)).toEqual([
      "kos198-active-ancient",
      "kos198-revoked-exact",
      "kos198-revoked-inside",
    ]);
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).consentsDeleted,
    ).toBe(0);
  });
});

describe("calls: purge_after window and recording objects", () => {
  async function call(
    t: string,
    tag: string,
    purgeAfter: Date | null,
    withKey = true,
  ) {
    const key = `${t}/calls/${tag}.bin`;
    if (withKey) await storage.put(key, enc.encode("audio"));
    const [row] = await tdb.admin`
      insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, purge_after, transcript, recording_key)
      values (${t}, ${contactOf(t)}, 'fake', ${"kos198-" + tag}, 'outbound', ${iso(plus(NOW, -400 * DAY))},
        ${purgeAfter ? iso(purgeAfter) : null}, 'kos198 transcript', ${withKey ? key : null})
      returning id`;
    return { id: row!.id as string, key };
  }
  const state = async (id: string) =>
    (
      await tdb.admin`select transcript, recording_key from calls where id = ${id}`
    )[0]!;

  it("clears transcript and recording when purge_after < now; keeps at exact now, later, and null", async () => {
    const past = await call(A, "past", plus(NOW, -SEC));
    const exact = await call(A, "exact", NOW);
    const future = await call(A, "future", plus(NOW, SEC));
    const none = await call(A, "none", null);
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.callsCleared).toBe(1);
    expect(await state(past.id)).toMatchObject({
      transcript: null,
      recording_key: null,
    });
    expect(await storage.get(past.key)).toBeNull();
    for (const kept of [exact, future, none]) {
      expect(await state(kept.id)).toMatchObject({
        transcript: "kos198 transcript",
        recording_key: kept.key,
      });
      expect(await storage.get(kept.key)).not.toBeNull();
    }
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).callsCleared,
    ).toBe(0);
  });

  it("does not delete a storage object whose key belongs to another tenant, but still clears the column", async () => {
    const foreignKey = `${B}/calls/foreign.bin`;
    await storage.put(foreignKey, enc.encode("b-audio"));
    const [row] = await tdb.admin`
      insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, purge_after, recording_key)
      values (${A}, ${contactA}, 'fake', 'kos198-foreign', 'outbound', ${iso(plus(NOW, -400 * DAY))}, ${iso(plus(NOW, -DAY))}, ${foreignKey})
      returning id`;
    await runRetentionPurge({ db: worker, now: NOW });
    expect((await state(row!.id)).recording_key).toBeNull();
    expect(await storage.get(foreignKey)).not.toBeNull();
  });

  it("a client's recording policy removes recordings after its own days only, per tenant, keeping the transcript", async () => {
    const policy = (t: string, days: number) =>
      tdb.admin`insert into tenant_recording_policy (tenant_id, disclosure_text, disclosure_version, recording_retention_days)
        values (${t}, 'Synthetic disclosure text', 'sha256:000000000000', ${days})`;
    await policy(A, 7);
    await policy(B, 30);
    const rec = async (t: string, tag: string, endedAt: Date) => {
      const key = `${t}/calls/${tag}.bin`;
      await storage.put(key, enc.encode("audio"));
      const [r] = await tdb.admin`
        insert into calls (tenant_id, contact_id, provider, provider_call_id, direction, started_at, ended_at, transcript, recording_key)
        values (${t}, ${contactOf(t)}, 'fake', ${"kos198-" + tag}, 'outbound', ${iso(plus(endedAt, -60 * SEC))}, ${iso(endedAt)}, 'kos198 transcript', ${key})
        returning id`;
      return { id: r!.id as string, key };
    };
    const aPast = await rec(A, "pol-a-past", plus(NOW, -7 * DAY - SEC));
    const aExact = await rec(A, "pol-a-exact", plus(NOW, -7 * DAY));
    const aNew = await rec(A, "pol-a-new", plus(NOW, -7 * DAY + SEC));
    const bSame = await rec(B, "pol-b-same-age", plus(NOW, -7 * DAY - SEC)); // old for A's 7 days, fine for B's 30
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.recordingsCleared).toBe(1);
    expect((await state(aPast.id)).recording_key).toBeNull();
    expect((await state(aPast.id)).transcript).toBe("kos198 transcript");
    expect(await storage.get(aPast.key)).toBeNull();
    for (const kept of [aExact, aNew, bSame]) {
      expect((await state(kept.id)).recording_key).toBe(kept.key);
      expect(await storage.get(kept.key)).not.toBeNull();
    }
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).recordingsCleared,
    ).toBe(0);
  });
});

describe("import files: 30-day boundary", () => {
  it("clears file_key when committed_at < now - 30 days; keeps exact cutoff and uncommitted batches", async () => {
    const cutoff = retentionCutoffs(NOW).importsBefore;
    const batch = async (t: string, tag: string, committedAt: Date | null) => {
      const key = `${t}/imports/${tag}.csv`;
      await storage.put(key, enc.encode("a,b"));
      const [r] = await tdb.admin`
        insert into import_batches (tenant_id, entity, imported_source, file_name, file_type, file_key, committed_at)
        values (${t}, 'contact', 'csv_other', ${"kos198-" + tag + ".csv"}, 'csv', ${key}, ${committedAt ? iso(committedAt) : null})
        returning id`;
      return { id: r!.id as string, key };
    };
    const past = await batch(A, "past", plus(cutoff, -SEC));
    const exact = await batch(A, "exact", cutoff);
    const inside = await batch(A, "inside", plus(cutoff, SEC));
    const uncommitted = await batch(B, "uncommitted", null);
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.importFilesDeleted).toBe(1);
    const key = async (id: string) =>
      (
        await tdb.admin`select file_key from import_batches where id = ${id}`
      )[0]!.file_key;
    expect(await key(past.id)).toBeNull();
    expect(await storage.get(past.key)).toBeNull();
    for (const kept of [exact, inside, uncommitted]) {
      expect(await key(kept.id)).toBe(kept.key);
      expect(await storage.get(kept.key)).not.toBeNull();
    }
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).importFilesDeleted,
    ).toBe(0);
  });
});

describe("webhook payloads: 30-day boundary (global pass)", () => {
  it("blanks payloads received before the cutoff, keeps the exact cutoff, ignores already-blank rows", async () => {
    const cutoff = retentionCutoffs(NOW).webhooksBefore;
    const ev = async (id: string, receivedAt: Date) => {
      await tdb.admin`insert into webhook_events (source, external_id, tenant_id, payload, received_at)
        values ('fake', ${"kos198-" + id}, ${A}, ${tdb.admin.json({ phone: "+15555550199" })}, ${iso(receivedAt)})`;
    };
    await ev("past", plus(cutoff, -SEC));
    await ev("exact", cutoff);
    await ev("inside", plus(cutoff, SEC));
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.webhookPayloadsCleared).toBe(1);
    const rows =
      await tdb.admin`select external_id, payload, last_error from webhook_events where external_id like 'kos198-%' order by external_id`;
    const by = Object.fromEntries(rows.map((r) => [r.external_id, r]));
    expect(by["kos198-past"]!.payload).toEqual({});
    expect(by["kos198-past"]!.last_error).toBe("retention_purged"); // was unprocessed
    expect(by["kos198-exact"]!.payload).toEqual({ phone: "+15555550199" });
    expect(by["kos198-inside"]!.payload).toEqual({ phone: "+15555550199" });
    expect(
      (await runRetentionPurge({ db: worker, now: NOW }))
        .webhookPayloadsCleared,
    ).toBe(0);
    await tdb.admin`delete from webhook_events where external_id like 'kos198-%' and tenant_id = ${A}`;
  });
});

describe("form submission IPs", () => {
  it("clears IPs older than the configured days (default 395) unless a portal_form consent rests on them", async () => {
    const days = 395;
    const [form] =
      await tdb.admin`insert into forms (tenant_id, slug, name) values (${A}, 'kos198-form', 'KOS198 form') returning id`;
    const [ver] =
      await tdb.admin`insert into form_versions (tenant_id, form_id, version, definition) values (${A}, ${form!.id}, 1, '{}'::jsonb) returning id`;
    const [wording] =
      await tdb.admin`insert into consent_wordings (tenant_id, key, version, channel, text)
      values (${A}, 'kos198_sms', 1, 'sms', 'Synthetic consent wording for the offline retention test.') returning id`;
    const sub = async (
      tag: string,
      at: Date,
      contactId: string,
      ip: string,
    ) => {
      const [r] =
        await tdb.admin`insert into form_submissions (tenant_id, form_id, form_version_id, idempotency_key, "values", ip, contact_id, created_at)
        values (${A}, ${form!.id}, ${ver!.id}, ${"kos198-key-" + tag}, '{}'::jsonb, ${ip}, ${contactId}, ${iso(at)}) returning id`;
      return r!.id as string;
    };
    const boundary = plus(NOW, -days * DAY);
    const past = await sub(
      "past",
      plus(boundary, -SEC),
      contactA,
      "203.0.113.1",
    );
    const exact = await sub("exact", boundary, contactA, "203.0.113.2");
    // A consent row rests on this one (same contact, form version and IP), so its IP stays.
    const evidence = await sub(
      "evidence",
      plus(boundary, -DAY),
      contactA,
      "203.0.113.3",
    );
    await tdb.admin`insert into consents (tenant_id, contact_id, channel, kind, source, captured_text, captured_at, ip, form_version_id, wording_id)
      values (${A}, ${contactA}, 'sms', 'express_written', 'portal_form', 'kos198-evidence', ${iso(plus(boundary, -DAY))}, '203.0.113.3', ${ver!.id}, ${wording!.id})`;
    const ip = async (id: string) =>
      (
        await tdb.admin`select host(ip) as ip from form_submissions where id = ${id}`
      )[0]!.ip;
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.submissionIpsCleared).toBe(1);
    expect(await ip(past)).toBeNull();
    expect(await ip(exact)).toBe("203.0.113.2");
    expect(await ip(evidence)).toBe("203.0.113.3");
    expect(
      (await runRetentionPurge({ db: worker, now: NOW })).submissionIpsCleared,
    ).toBe(0);
  });
});

describe("legal hold and tenant separation", () => {
  it("a tenant on legal hold keeps everything; the other tenant is still purged; lifting the hold resumes", async () => {
    const cutoff = retentionCutoffs(NOW).messagesBefore;
    await addMessage(A, "kos198-hold-a", plus(cutoff, -DAY));
    await addMessage(B, "kos198-hold-b", plus(cutoff, -DAY));
    await tdb.admin`update tenants set legal_hold_at = ${iso(plus(NOW, -DAY))} where id = ${A}`;
    const held = await runRetentionPurge({ db: worker, now: NOW });
    expect(held.messagesDeleted).toBe(1);
    expect(await messageBodies(A)).toEqual(["kos198-hold-a"]);
    expect(await messageBodies(B)).toEqual([]);
    await tdb.admin`update tenants set legal_hold_at = null where id = ${A}`;
    const freed = await runRetentionPurge({ db: worker, now: NOW });
    expect(freed.messagesDeleted).toBe(1);
    expect(await messageBodies(A)).toEqual([]);
  });

  // DEFECT CANDIDATE D-1 (documented, not fixed): the legal-hold early return lives inside purgeTenant,
  // but the webhook payload pass is a separate global pass with no hold check. This test pins the
  // current behavior so a fix is a deliberate, visible change.
  it("D-1: a legal-hold tenant still has old webhook payloads blanked (the hold does not cover them)", async () => {
    const cutoff = retentionCutoffs(NOW).webhooksBefore;
    await tdb.admin`insert into webhook_events (source, external_id, tenant_id, payload, received_at)
      values ('fake', 'kos198-hold-hook', ${A}, ${tdb.admin.json({ phone: "+15555550199" })}, ${iso(plus(cutoff, -DAY))})`;
    await tdb.admin`update tenants set legal_hold_at = ${iso(plus(NOW, -DAY))} where id = ${A}`;
    const counts = await runRetentionPurge({ db: worker, now: NOW });
    expect(counts.webhookPayloadsCleared).toBe(1);
    const [row] =
      await tdb.admin`select payload from webhook_events where external_id = 'kos198-hold-hook'`;
    expect(row!.payload).toEqual({});
    await tdb.admin`delete from webhook_events where external_id = 'kos198-hold-hook'`;
  });

  it.each(["onboarding", "active", "suspended", "offboarded"])(
    "purges a %s tenant (every allowed tenant status is in the retention list)",
    async (status) => {
      const cutoff = retentionCutoffs(NOW).messagesBefore;
      await addMessage(B, "kos198-status-b", plus(cutoff, -DAY));
      const [{ status: original }] =
        await tdb.admin`select status from tenants where id = ${B}`;
      try {
        await tdb.admin`update tenants set status = ${status} where id = ${B}`;
        const counts = await runRetentionPurge({ db: worker, now: NOW });
        expect(counts.messagesDeleted).toBe(1);
        expect(await messageBodies(B)).toEqual([]);
      } finally {
        await tdb.admin`update tenants set status = ${original} where id = ${B}`;
      }
    },
  );
});

describe("offline guarantees", () => {
  it("made no network call: fetch was stubbed to throw and never invoked", () => {
    expect(
      (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls,
    ).toHaveLength(0);
  });
});
