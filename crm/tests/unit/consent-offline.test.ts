import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canContact } from "@/server/consent";
import {
  checkWindow,
  intersect,
  isValidTimeZone,
} from "@/server/consent/quiet-hours";
import {
  consentRefused,
  dncPhones,
  suppressedContactIds,
} from "@/server/imports/consent-guard";
import {
  loadConsentEvidence,
  renderConsentEvidencePdf,
} from "@/server/consent/evidence";
import { AppError } from "@/server/errors";
import {
  fakeTx,
  syntheticConsent,
  syntheticContact,
} from "../helpers/fake-consent-tx";

// KOS-120: offline tests, synthetic data, fake storage, fixed clock. Any network call fails the test.
const TENANT = { tenantId: "00000000-0000-4000-8000-0000000000a1" } as never;
const CID = "00000000-0000-4000-8000-000000000001";
const fetchSpy = vi.fn(() => {
  throw new Error("network call attempted in an offline test");
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const at = (iso: string) => new Date(iso);
// 2026-12-30 is standard time in Los Angeles (UTC-8).
const TEN_AM_LA = at("2026-12-30T18:00:00Z");
const TEN_PM_LA = at("2026-12-31T06:00:00Z");

async function decide(
  store: Parameters<typeof fakeTx>[0],
  now: Date,
  channel: "phone_call" | "sms" | "email" = "phone_call",
  opts: Parameters<typeof canContact>[4] = {},
) {
  const f = fakeTx(store);
  const d = await canContact(TENANT, CID, channel, now, { ...opts, tx: f.tx });
  return { d, f };
}
const consented = () => ({
  contacts: [syntheticContact()],
  consents: [syntheticConsent()],
  tenants: [{ timezone: "America/Los_Angeles" }],
});

describe("canContact with a fixed clock", () => {
  it("allows a consented contact at 10:00 local", async () => {
    const { d } = await decide(consented(), TEN_AM_LA);
    expect(d).toEqual({ allowed: true });
  });

  it("blocks the same contact in quiet hours and gives the next 08:00 local as retryAt", async () => {
    const { d } = await decide(consented(), TEN_PM_LA);
    expect(d).toEqual({
      allowed: false,
      reason: "quiet_hours",
      retryAt: at("2026-12-31T16:00:00Z"),
    });
  });

  it("opens at 08:00 and closes at 21:00 sharp", async () => {
    expect(
      (await decide(consented(), at("2026-12-30T15:59:00Z"))).d.allowed,
    ).toBe(false);
    expect(
      (await decide(consented(), at("2026-12-30T16:00:00Z"))).d.allowed,
    ).toBe(true);
    expect(
      (await decide(consented(), at("2026-12-31T04:59:00Z"))).d.allowed,
    ).toBe(true);
    expect(
      (await decide(consented(), at("2026-12-31T05:00:00Z"))).d.allowed,
    ).toBe(false);
  });

  it("blocks a contact with no consent evidence", async () => {
    const { d } = await decide({ ...consented(), consents: [] }, TEN_AM_LA);
    expect(d).toEqual({ allowed: false, reason: "no_consent" });
  });

  it("treats a missing contact (or another tenant under RLS) as no consent and writes no activity", async () => {
    const { d, f } = await decide({ ...consented(), contacts: [] }, TEN_AM_LA);
    expect(d).toEqual({ allowed: false, reason: "no_consent" });
    expect(f.activityRows()).toHaveLength(0);
  });

  it("applies consent per channel row set; email ignores quiet hours and phone DNC", async () => {
    const store = {
      ...consented(),
      consents: [syntheticConsent({ channel: "email" })],
      dncEntries: [{ e164: "+12025550101" }],
    };
    expect((await decide(store, TEN_PM_LA, "email")).d).toEqual({
      allowed: true,
    });
    expect((await decide(store, TEN_AM_LA, "phone_call")).d).toMatchObject({
      reason: "internal_dnc",
    });
  });
});

describe("revoked consent, opt-outs and DNC", () => {
  it("blocks a grant that has revokedAt set", async () => {
    const store = {
      ...consented(),
      consents: [syntheticConsent({ revokedAt: "2026-12-10T00:00:00.000Z" })],
    };
    expect((await decide(store, TEN_AM_LA)).d).toEqual({
      allowed: false,
      reason: "consent_revoked",
    });
  });

  it.each(["sms_keyword", "call", "email_link"])(
    "opt-out via %s reads as opted_out",
    async (source) => {
      const store = {
        ...consented(),
        consents: [syntheticConsent({ kind: "opt_out", source })],
      };
      expect((await decide(store, TEN_AM_LA)).d).toMatchObject({
        reason: "opted_out",
      });
    },
  );

  it("opt-out recorded by staff reads as consent_revoked", async () => {
    const store = {
      ...consented(),
      consents: [syntheticConsent({ kind: "opt_out", source: "staff" })],
    };
    expect((await decide(store, TEN_AM_LA)).d).toMatchObject({
      reason: "consent_revoked",
    });
  });

  it("on a timestamp tie the most restrictive row wins: dnc over opt_out over grant", async () => {
    const grant = syntheticConsent({ id: "g" });
    const out = syntheticConsent({ id: "o", kind: "opt_out", source: "call" });
    const dnc = syntheticConsent({ id: "d", kind: "dnc" });
    expect(
      (await decide({ ...consented(), consents: [grant, out] }, TEN_AM_LA)).d,
    ).toMatchObject({
      reason: "opted_out",
    });
    expect(
      (await decide({ ...consented(), consents: [grant, out, dnc] }, TEN_AM_LA))
        .d,
    ).toMatchObject({ reason: "internal_dnc" });
  });

  it("a newer grant after an older opt-out re-allows contact (newest row decides)", async () => {
    const newer = syntheticConsent({
      id: "n",
      capturedAt: "2026-12-20T00:00:00.000Z",
    });
    const older = syntheticConsent({
      id: "o",
      kind: "opt_out",
      source: "call",
      capturedAt: "2026-12-02T00:00:00.000Z",
    });
    expect(
      (await decide({ ...consented(), consents: [newer, older] }, TEN_AM_LA)).d,
    ).toEqual({
      allowed: true,
    });
  });

  it("contact.doNotCallAt blocks phone channels before anything else, even in quiet hours", async () => {
    const store = {
      ...consented(),
      contacts: [syntheticContact({ doNotCallAt: "2026-12-01T00:00:00.000Z" })],
    };
    expect((await decide(store, TEN_PM_LA, "sms")).d).toMatchObject({
      reason: "internal_dnc",
    });
  });

  it("a DNC list hit on a secondary phone blocks", async () => {
    const store = {
      ...consented(),
      contacts: [syntheticContact({ phones: ["+12025550102"] })],
      dncEntries: [{ e164: "+12025550102" }],
    };
    expect((await decide(store, TEN_AM_LA)).d).toMatchObject({
      reason: "internal_dnc",
    });
  });

  it("revoked consent is reported ahead of quiet hours (final denials come first)", async () => {
    const store = {
      ...consented(),
      consents: [syntheticConsent({ revokedAt: "2026-12-10T00:00:00.000Z" })],
    };
    expect((await decide(store, TEN_PM_LA)).d).toMatchObject({
      reason: "consent_revoked",
    });
  });
});

describe("time zones and daylight saving", () => {
  const ny = {
    contacts: [
      syntheticContact({
        timezone: "America/New_York",
        address: { state: "NY" },
      }),
    ],
    consents: [syntheticConsent()],
    tenants: [{ timezone: "America/New_York" }],
  };

  it("spring forward (2026-03-08, New York): 07:59 EDT closed, 08:00 EDT open", async () => {
    expect((await decide(ny, at("2026-03-08T11:59:00Z"))).d.allowed).toBe(
      false,
    );
    expect((await decide(ny, at("2026-03-08T12:00:00Z"))).d.allowed).toBe(true);
  });

  it("evening before spring forward reopens at 08:00 EDT, 12:00Z (not 13:00Z)", async () => {
    const { d } = await decide(ny, at("2026-03-08T02:00:00Z")); // 21:00 EST Mar 7
    expect(d).toEqual({
      allowed: false,
      reason: "quiet_hours",
      retryAt: at("2026-03-08T12:00:00Z"),
    });
  });

  it("fall back (2026-11-01, New York): 21:00 EDT the night before reopens at 08:00 EST, 13:00Z", async () => {
    const { d } = await decide(ny, at("2026-11-01T01:00:00Z")); // 21:00 EDT Oct 31
    expect(d).toEqual({
      allowed: false,
      reason: "quiet_hours",
      retryAt: at("2026-11-01T13:00:00Z"),
    });
  });

  it("the repeated 01:xx hour on fall-back day is still quiet hours", async () => {
    expect((await decide(ny, at("2026-11-01T05:30:00Z"))).d.allowed).toBe(
      false,
    ); // 01:30 EDT
    expect((await decide(ny, at("2026-11-01T06:30:00Z"))).d.allowed).toBe(
      false,
    ); // 01:30 EST
  });

  it("Arizona has no daylight saving: 10:00 MST in July is open", async () => {
    const az = {
      contacts: [
        syntheticContact({
          timezone: "America/Phoenix",
          address: { state: "AZ" },
        }),
      ],
      consents: [syntheticConsent()],
      tenants: [{ timezone: "America/Phoenix" }],
    };
    expect((await decide(az, at("2026-07-15T17:00:00Z"))).d.allowed).toBe(true);
    expect((await decide(az, at("2026-07-15T14:00:00Z"))).d.allowed).toBe(
      false,
    ); // 07:00
  });

  it("uses the contact zone, not the tenant zone", async () => {
    const store = {
      contacts: [syntheticContact({ timezone: "America/New_York" })],
      consents: [syntheticConsent()],
      tenants: [{ timezone: "America/Los_Angeles" }],
    };
    // 15:00Z is 10:00 in New York but 07:00 in Los Angeles.
    expect((await decide(store, at("2026-12-30T15:00:00Z"))).d.allowed).toBe(
      true,
    );
  });

  it("falls back to the tenant zone when the contact zone is missing or invalid", async () => {
    for (const timezone of [null, "Not/AZone", ""]) {
      const store = {
        ...consented(),
        contacts: [syntheticContact({ timezone })],
      };
      expect((await decide(store, TEN_AM_LA)).d).toEqual({ allowed: true });
      expect((await decide(store, TEN_PM_LA)).d).toMatchObject({
        reason: "quiet_hours",
      });
    }
  });

  it("denies unknown_timezone when neither zone is usable, rather than guessing", async () => {
    for (const tenantRows of [
      [{ timezone: null }],
      [{ timezone: "Nope/Zone" }],
      [],
    ]) {
      const store = {
        contacts: [syntheticContact({ timezone: null })],
        consents: [syntheticConsent()],
        tenants: tenantRows,
      };
      expect((await decide(store, TEN_AM_LA)).d).toEqual({
        allowed: false,
        reason: "unknown_timezone",
      });
    }
  });

  it("email does not need a time zone", async () => {
    const store = {
      contacts: [syntheticContact({ timezone: null })],
      consents: [syntheticConsent({ channel: "email" })],
      tenants: [],
    };
    expect((await decide(store, TEN_AM_LA, "email")).d).toEqual({
      allowed: true,
    });
  });

  it("the stricter of default, state and tenant windows wins", async () => {
    const wide = { startMinute: 6 * 60, endMinute: 23 * 60 };
    const at0830 = at("2026-12-30T16:30:00Z");
    const at0730 = at("2026-12-30T15:30:00Z");
    expect(
      (await decide(consented(), at0730, "phone_call", { tenantWindow: wide }))
        .d.allowed,
    ).toBe(false);
    const state = { CA: { startMinute: 9 * 60, endMinute: 20 * 60 } };
    expect(
      (await decide(consented(), at0830, "phone_call", { stateWindows: state }))
        .d,
    ).toMatchObject({
      reason: "quiet_hours",
      retryAt: at("2026-12-30T17:00:00Z"),
    });
  });
});

describe("audit row", () => {
  it("writes one activities row per decision with reason, channel, rule version and retryAt", async () => {
    const { f } = await decide(consented(), TEN_PM_LA, "phone_call", {
      purpose: "speed_to_lead",
      ruleVersion: "v-test",
    });
    const rows = f.activityRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      summary: "blocked: quiet_hours (phone_call)",
      occurredAt: TEN_PM_LA.toISOString(),
      meta: {
        check: "can_contact",
        allowed: false,
        reason: "quiet_hours",
        purpose: "speed_to_lead",
        ruleVersion: "v-test",
        retryAt: "2026-12-31T16:00:00.000Z",
      },
    });
  });

  it("an allow row has reason null; audit:false writes nothing; read-only context writes nothing", async () => {
    const a = await decide(consented(), TEN_AM_LA);
    expect(a.f.activityRows()[0]).toMatchObject({
      summary: "contact allowed: phone_call",
      meta: { allowed: true, reason: null, retryAt: null },
    });
    expect(
      (
        await decide(consented(), TEN_AM_LA, "phone_call", { audit: false })
      ).f.activityRows(),
    ).toHaveLength(0);
    const f = fakeTx(consented());
    await canContact(
      { ...(TENANT as object), readOnly: true } as never,
      CID,
      "phone_call",
      TEN_AM_LA,
      {
        tx: f.tx,
      },
    );
    expect(f.activityRows()).toHaveLength(0);
  });
});

describe("quiet-hours helpers", () => {
  it("isValidTimeZone", () => {
    expect(isValidTimeZone("America/Chicago")).toBe(true);
    for (const bad of [null, undefined, "", "Chicago", "Mars/Phobos"]) {
      expect(isValidTimeZone(bad)).toBe(false);
    }
  });

  it("a skipped wall-clock start opens at the first instant after the gap", () => {
    // 02:30 on 2026-03-08 does not exist in New York. The code uses the pre-change offset (EST),
    // so it opens at 07:30Z (03:30 EDT), the same instant the window would have opened on a normal day.
    const r = checkWindow(at("2026-03-08T06:00:00Z"), "America/New_York", {
      startMinute: 150,
      endMinute: 600,
    });
    expect(r.open).toBe(false);
    if (!r.open)
      expect(r.nextOpen.toISOString()).toBe("2026-03-08T07:30:00.000Z");
  });

  it("intersect never widens", () => {
    expect(
      intersect(
        { startMinute: 480, endMinute: 1260 },
        { startMinute: 300, endMinute: 1400 },
      ),
    ).toEqual({
      startMinute: 480,
      endMinute: 1260,
    });
  });
});

describe("import consent guard (fake storage)", () => {
  it("flags contacts with doNotCallAt without touching storage", async () => {
    const f = fakeTx({ consents: [] });
    const set = await suppressedContactIds(f.tx, [
      { id: "a", doNotCallAt: "2026-01-01" },
      { id: "b" },
    ]);
    expect([...set]).toEqual(["a"]);
  });

  it("flags contacts that have an opt-out or dnc consent row", async () => {
    const f = fakeTx({ consents: [{ contactId: "b" }] });
    const set = await suppressedContactIds(f.tx, [{ id: "a" }, { id: "b" }]);
    expect([...set]).toEqual(["b"]);
  });

  it("empty input returns an empty set and an empty phone list returns an empty set", async () => {
    const f = fakeTx({
      consents: [{ contactId: "zzz" }],
      dncEntries: [{ e164: "+12025550101" }],
    });
    expect((await suppressedContactIds(f.tx, [])).size).toBe(0);
    expect((await dncPhones(f.tx, [])).size).toBe(0);
  });

  it("dncPhones returns listed numbers", async () => {
    const f = fakeTx({ dncEntries: [{ e164: "+12025550101" }] });
    expect([
      ...(await dncPhones(f.tx, ["+12025550101", "+12025550102"])),
    ]).toEqual(["+12025550101"]);
  });

  it("consentRefused: opt-out contact, DNC phone for a new row, and the clean cases", async () => {
    const optedOut = fakeTx({ consents: [{ contactId: "c1" }] });
    expect(
      await consentRefused(optedOut.tx, { id: "c1", phones: [] }, []),
    ).toBe(true);
    const dncNew = fakeTx({ dncEntries: [{ e164: "+12025550101" }] });
    expect(await consentRefused(dncNew.tx, null, ["+12025550101"])).toBe(true);
    const clean = fakeTx({});
    expect(
      await consentRefused(
        clean.tx,
        { id: "c2", phones: ["+12025550103"] },
        [],
      ),
    ).toBe(false);
    expect(await consentRefused(clean.tx, null, ["+12025550103"])).toBe(false);
    expect(
      await consentRefused(
        clean.tx,
        { id: "c3", doNotCallAt: "2026-01-01", phones: [] },
        [],
      ),
    ).toBe(true);
  });
});

describe("consent evidence", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    consent: syntheticConsent({
      ip: "203.0.113.9",
      userAgent: "SyntheticAgent/1.0",
      pageUrl: "https://example.invalid/form",
    }),
    formId: null,
    formVersion: null,
    wordingSha256: null,
    timezone: "America/Los_Angeles",
    ...over,
  });

  it("builds evidence with UTC and local time, hashes the kept text, and writes an audit row", async () => {
    const f = fakeTx({ evidence: [row()] });
    const e = await loadConsentEvidence(
      f.tx,
      "00000000-0000-4000-8000-0000000000c1",
    );
    expect(e.capturedAtUtc).toBe("2026-12-01T18:00:00.000Z");
    expect(e.capturedAtLocal).toContain("10:00:00");
    expect(e.timezone).toBe("America/Los_Angeles");
    expect(e.wordingSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(e.revokedAt).toBeNull();
    expect(f.executed).toHaveLength(1);
  });

  it("prefers the stored wording hash and reports revocation", async () => {
    const hash = "a".repeat(64);
    const f = fakeTx({
      evidence: [
        row({
          wordingSha256: hash,
          consent: syntheticConsent({ revokedAt: "2026-12-05T00:00:00Z" }),
        }),
      ],
    });
    const e = await loadConsentEvidence(
      f.tx,
      "00000000-0000-4000-8000-0000000000c1",
    );
    expect(e.wordingSha256).toBe(hash);
    expect(e.revokedAt).toBe("2026-12-05T00:00:00.000Z");
  });

  it("missing tenant zone falls back to UTC; an invalid zone falls back to an ISO string", async () => {
    const none = await loadConsentEvidence(
      fakeTx({ evidence: [row({ timezone: null })] }).tx,
      "00000000-0000-4000-8000-0000000000c1",
    );
    expect(none.timezone).toBe("UTC");
    const bad = await loadConsentEvidence(
      fakeTx({ evidence: [row({ timezone: "Bad/Zone" })] }).tx,
      "00000000-0000-4000-8000-0000000000c1",
    );
    expect(bad.capturedAtLocal).toBe("2026-12-01T18:00:00.000Z");
  });

  it("a malformed id or no row reads as NOT_FOUND and writes no audit row", async () => {
    const f = fakeTx({ evidence: [] });
    await expect(
      loadConsentEvidence(f.tx, "not-a-uuid"),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      loadConsentEvidence(f.tx, "00000000-0000-4000-8000-0000000000c1"),
    ).rejects.toBeInstanceOf(AppError);
    expect(f.executed).toHaveLength(0);
  });

  it("renders a PDF offline containing the consent facts", async () => {
    const f = fakeTx({ evidence: [row()] });
    const e = await loadConsentEvidence(
      f.tx,
      "00000000-0000-4000-8000-0000000000c1",
    );
    const pdf = await renderConsentEvidencePdf(e);
    const raw = Buffer.from(pdf).toString("latin1");
    // pdfkit writes standard-font text as hex strings in the content stream; decode them.
    const text = [...raw.matchAll(/<([0-9a-f]{2,})>/gi)]
      .map((m) => Buffer.from(m[1]!, "hex").toString("latin1"))
      .join("");
    expect(raw.startsWith("%PDF")).toBe(true);
    expect(text).toContain("Consent record");
    expect(text).toContain("Synthetic wording");
  });
});
