import { describe, expect, it } from "vitest";
import {
  DEFAULT_MISSED_CALL_BODY,
  MISSED_CALL_MAX_CHARS,
  fillMissedCallBody,
  validateMissedCallBody,
} from "@/server/missed-call/template";
import { parseEnv } from "@/server/env";

// KOS-165. Offline: pure functions, synthetic names, no network.
describe("KOS-165 missed-call template rendering", () => {
  it("fills {business} everywhere and leaves no raw token in the default text", () => {
    const out = fillMissedCallBody(DEFAULT_MISSED_CALL_BODY, {
      business: "Test Roofing Co",
    });
    expect(out).toBe(
      "Sorry we missed your call to Test Roofing Co. Reply here and our team will get back to you. Reply STOP to opt out.",
    );
    expect(out).not.toMatch(/[{}]/);
  });
  it("replaces repeated tokens", () => {
    expect(
      fillMissedCallBody("{business} / {business}", { business: "A" }),
    ).toBe("A / A");
  });
  it("renders {callback_number} as empty when absent or null", () => {
    expect(
      fillMissedCallBody("Call {callback_number}.", { business: "A" }),
    ).toBe("Call .");
    expect(
      fillMissedCallBody("Call {callback_number}.", {
        business: "A",
        callbackNumber: null,
      }),
    ).toBe("Call .");
  });
  it("does not re-expand tokens inside a business name", () => {
    expect(
      fillMissedCallBody("Hi {business}.", { business: "{callback_number}" }),
    ).toBe("Hi .");
  });
  it("accepts a valid custom text and trims it", () => {
    expect(
      validateMissedCallBody("  Hi from {business}, call {callback_number}  "),
    ).toEqual({
      ok: true,
      body: "Hi from {business}, call {callback_number}",
    });
  });
  it("accepts exactly the max length and rejects one over", () => {
    const base = "{business} ";
    const ok = base + "x".repeat(MISSED_CALL_MAX_CHARS - base.length);
    expect(validateMissedCallBody(ok).ok).toBe(true);
    expect(validateMissedCallBody(ok + "x").ok).toBe(false);
  });
  it("rejects links, bare domains, www, unknown tokens and empty tokens with a reason", () => {
    for (const bad of [
      "Hi {business} http://x.test",
      "Hi {business} www.thing",
      "Hi {business} acme.io",
      "Hi {business} {name}",
      "Hi {business} {}",
    ]) {
      const r = validateMissedCallBody(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

describe("KOS-165 safe flag defaults", () => {
  const minimal: Record<string, string | undefined> = {
    NODE_ENV: "test",
    APP_BASE_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://u:p@localhost:5432/db",
    DATABASE_URL_AUTH: "postgres://a:p@localhost:5432/db",
    BETTER_AUTH_SECRET: "x".repeat(32),
    APP_ENCRYPTION_KEY: "y".repeat(32),
    PROVIDER_MODE: "stub",
  };
  it("PROVIDER_MODE=stub with OUTBOUND_ENABLED unset parses with outbound false", () => {
    const env = parseEnv(minimal);
    expect(env.OUTBOUND_ENABLED).toBe(false);
    expect(env.PROVIDER_MODE).toBe("stub");
  });
  it("PROVIDER_MODE unset defaults to live, so stub must be set explicitly (observation)", () => {
    const { PROVIDER_MODE: _omit, ...rest } = minimal;
    expect(parseEnv(rest).PROVIDER_MODE).toBe("live");
    expect(parseEnv(rest).OUTBOUND_ENABLED).toBe(false);
  });
  it("PROVIDER_MODE=stub with OUTBOUND_ENABLED=true is rejected", () => {
    expect(() => parseEnv({ ...minimal, OUTBOUND_ENABLED: "true" })).toThrow(
      /PROVIDER_MODE: PROVIDER_MODE=stub requires OUTBOUND_ENABLED=false/,
    );
  });
});
