import { describe, expect, it } from "vitest";
import { parseEnv } from "@/server/env";
import { estimateKey, estimatePayloadSchema } from "@/server/shop/estimates";
import { SAMPLE_ESTIMATES } from "../fixtures/estimates/samples";

// KOS-141: offline checks, synthetic data only. No network, no database.
const baseEnv = {
  APP_BASE_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://u:p@localhost:5432/x",
  DATABASE_URL_WORKER: "postgres://u:p@localhost:5432/x",
  DATABASE_URL_AUTH: "postgres://u:p@localhost:5432/x",
  BETTER_AUTH_SECRET: "x".repeat(32),
  APP_ENCRYPTION_KEY: "y".repeat(32),
};

describe("ESTIMATE_INTAKE_ENABLED default", () => {
  it("is false when unset, and OUTBOUND_ENABLED is false", () => {
    const env = parseEnv(baseEnv);
    expect(env.ESTIMATE_INTAKE_ENABLED).toBe(false);
    expect(env.OUTBOUND_ENABLED).toBe(false);
  });
  it('is true only for the literal string "true"', () => {
    expect(
      parseEnv({ ...baseEnv, ESTIMATE_INTAKE_ENABLED: "true" })
        .ESTIMATE_INTAKE_ENABLED,
    ).toBe(true);
    expect(
      parseEnv({ ...baseEnv, ESTIMATE_INTAKE_ENABLED: "false" })
        .ESTIMATE_INTAKE_ENABLED,
    ).toBe(false);
    expect(() =>
      parseEnv({ ...baseEnv, ESTIMATE_INTAKE_ENABLED: "1" }),
    ).toThrow();
  });
});

describe("estimate schema, extra cases", () => {
  const ok = SAMPLE_ESTIMATES.insurance!;
  it.each(["Cash", "CASH", "cash", " cash "])(
    "refuses payment type %j",
    (paymentType) => {
      expect(
        estimatePayloadSchema.safeParse({ ...ok, paymentType }).success,
      ).toBe(false);
    },
  );
  it("refuses a negative, fractional or oversize total", () => {
    for (const totalCents of [-1, 1.5, 100_000_001])
      expect(
        estimatePayloadSchema.safeParse({ ...ok, totalCents }).success,
      ).toBe(false);
  });
  it("refuses an unknown status and an unknown vehicle key", () => {
    expect(
      estimatePayloadSchema.safeParse({ ...ok, status: "paid" }).success,
    ).toBe(false);
    expect(
      estimatePayloadSchema.safeParse({
        ...ok,
        vehicle: { make: "Honda", plate: "X" },
      }).success,
    ).toBe(false);
  });
  it("defaults status to quoted and source to estimate_intake", () => {
    const { source, ...rest } = ok;
    void source;
    const e = estimatePayloadSchema.parse(rest);
    expect(e.status).toBe("quoted");
    expect(e.source).toBe("estimate_intake");
  });
  it("keys equal for case/space variants of the same estimate number", () => {
    expect(estimateKey({ estimateNumber: " est test 1" })).toBe(
      estimateKey({ estimateNumber: "EST TEST 1" }),
    );
  });
});
