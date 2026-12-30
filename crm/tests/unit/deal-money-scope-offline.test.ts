import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Actor } from "@/server/auth/permissions";
import { AppError } from "@/server/errors";
import {
  formatCents,
  MAX_VALUE_CENTS,
  parseMoneyToCents,
} from "@/server/deals/money";
import { createDealSchema, updateDealSchema } from "@/server/deals/schemas";

// KOS-185: offline tests for deals/money.ts and deals/scope.ts. Synthetic ids only. Any real
// network call fails the test (fetch and sockets are replaced for the whole file).

const requestScope = vi.fn();
vi.mock("@/server/shell", () => ({
  requestScope: (h: Headers) => requestScope(h),
}));

const T_A = "11111111-1111-4111-8111-111111111111";
const T_B = "22222222-2222-4222-8222-222222222222";
const USER = "aaaaaaa1-0000-4000-8000-000000000001";

const member = (tenantId: string, role: "owner" | "staff"): Actor => ({
  userId: USER,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null,
});
const ctxOf = (tenantId: string) => ({
  tenantId,
  userId: USER,
  role: "owner" as const,
});

beforeEach(() => {
  requestScope.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("network call attempted in an offline test");
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("deals/money.ts rounding and parsing", () => {
  it("turns dollars into whole cents without float drift", () => {
    // 0.29 * 100 is 28.999999999999996 in floating point; the parser must not round that wrong.
    expect(parseMoneyToCents("0.29")).toBe(29);
    expect(parseMoneyToCents("1.15")).toBe(115);
    expect(parseMoneyToCents("19.99")).toBe(1999);
    expect(parseMoneyToCents("1234567.89")).toBe(123_456_789);
    expect(parseMoneyToCents("0.1")).toBe(10);
    expect(parseMoneyToCents(".5")).toBeNull();
    expect(parseMoneyToCents("5.")).toBeNull();
  });

  it("accepts the formats a person types and trims whitespace", () => {
    expect(parseMoneyToCents("  $1,000  ")).toBe(100_000);
    expect(parseMoneyToCents("1,000,000.00")).toBe(100_000_000);
    expect(parseMoneyToCents(12.5)).toBe(1250);
    expect(parseMoneyToCents(0)).toBe(0);
    expect(parseMoneyToCents("0.00")).toBe(0);
    expect(parseMoneyToCents("007")).toBe(700);
  });

  it("refuses half cents rather than rounding them", () => {
    for (const bad of ["0.001", "10.005", "1.234", "9.999"])
      expect(parseMoneyToCents(bad)).toBeNull();
    // A number input of 0.005 stringifies as 0.005 and is refused too.
    expect(parseMoneyToCents(0.005)).toBeNull();
  });

  it("enforces the integer column ceiling exactly", () => {
    expect(MAX_VALUE_CENTS).toBe(2_147_483_647);
    expect(parseMoneyToCents("21474836.47")).toBe(MAX_VALUE_CENTS);
    expect(parseMoneyToCents("21474836.48")).toBeNull();
    expect(parseMoneyToCents("99999999999999999999")).toBeNull();
  });

  it("refuses garbage, negatives, other currencies and exponent forms", () => {
    for (const bad of [
      "",
      " ",
      "-5",
      "+5",
      "abc",
      "1e3",
      "€5",
      "1 000",
      "$$5",
      "1.2.3",
      "NaN",
      "Infinity",
    ]) {
      expect(parseMoneyToCents(bad), bad).toBeNull();
    }
    expect(parseMoneyToCents(-1)).toBeNull();
    expect(parseMoneyToCents(Number.NaN)).toBeNull();
  });

  it("formats whole dollars without decimals and cents with two", () => {
    expect(formatCents(0)).toBe("$0");
    expect(formatCents(1)).toBe("$0.01");
    expect(formatCents(100)).toBe("$1");
    expect(formatCents(1999)).toBe("$19.99");
    expect(formatCents(1_250_000)).toBe("$12,500");
    expect(formatCents(1_250_050)).toBe("$12,500.50");
    expect(formatCents(MAX_VALUE_CENTS)).toBe("$21,474,836.47");
  });

  it("round-trips every cent value in a sample, and sums stay exact in integer cents", () => {
    for (const cents of [
      0, 1, 9, 10, 99, 100, 101, 12_345, 99_999, 2_147_483_647,
    ]) {
      const text = formatCents(cents);
      expect(parseMoneyToCents(text), text).toBe(cents);
    }
    const line = [parseMoneyToCents("0.10")!, parseMoneyToCents("0.20")!];
    expect(line[0] + line[1]).toBe(30); // 0.1 + 0.2 would be 0.30000000000000004 as floats
  });

  it("deal schemas reject fractional cents, negatives and values over the ceiling", () => {
    const base = { title: "Synthetic job" };
    expect(
      createDealSchema.safeParse({ ...base, valueCents: 12.5 }).success,
    ).toBe(false);
    expect(
      createDealSchema.safeParse({ ...base, valueCents: -1 }).success,
    ).toBe(false);
    expect(
      createDealSchema.safeParse({ ...base, valueCents: MAX_VALUE_CENTS + 1 })
        .success,
    ).toBe(false);
    expect(
      createDealSchema.safeParse({ ...base, valueCents: MAX_VALUE_CENTS })
        .success,
    ).toBe(true);
    expect(createDealSchema.parse(base).valueCents).toBe(0);
    expect(updateDealSchema.safeParse({ valueCents: 0.5 }).success).toBe(false);
  });
});

describe("deals/scope.ts dealsScope", () => {
  const load = async () => (await import("@/server/deals/scope")).dealsScope;

  it("returns the caller's own tenant context for an owner, read and write", async () => {
    requestScope.mockResolvedValue({
      ctx: ctxOf(T_A),
      actor: member(T_A, "owner"),
    });
    const dealsScope = await load();
    await expect(dealsScope(new Headers())).resolves.toEqual(ctxOf(T_A));
    await expect(dealsScope(new Headers(), "write")).resolves.toEqual(
      ctxOf(T_A),
    );
  });

  it("returns null when requestScope says FORBIDDEN (no tenant)", async () => {
    requestScope.mockRejectedValue(new AppError("FORBIDDEN"));
    const dealsScope = await load();
    await expect(dealsScope(new Headers())).resolves.toBeNull();
  });

  it("rethrows any other error instead of hiding it", async () => {
    requestScope.mockRejectedValue(new Error("db down"));
    const dealsScope = await load();
    await expect(dealsScope(new Headers())).rejects.toThrow("db down");
    requestScope.mockRejectedValue(new AppError("NOT_FOUND"));
    await expect(dealsScope(new Headers())).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("denies an actor whose membership is for another tenant (tenant A context, tenant B member)", async () => {
    requestScope.mockResolvedValue({
      ctx: ctxOf(T_A),
      actor: member(T_B, "owner"),
    });
    const dealsScope = await load();
    await expect(dealsScope(new Headers())).resolves.toBeNull();
    await expect(dealsScope(new Headers(), "write")).resolves.toBeNull();
  });

  it("denies an actor with no membership and no Kynetic role", async () => {
    requestScope.mockResolvedValue({
      ctx: ctxOf(T_A),
      actor: {
        userId: USER,
        kyneticRole: null,
        membership: null,
        viewAs: null,
      } as Actor,
    });
    const dealsScope = await load();
    await expect(dealsScope(new Headers())).resolves.toBeNull();
  });

  it("Kynetic staff outside a view-as session get null; read-only view-as can read but not write", async () => {
    const admin = (viewAs: Actor["viewAs"]): Actor => ({
      userId: USER,
      kyneticRole: "admin",
      membership: null,
      viewAs,
    });
    const dealsScope = await load();

    requestScope.mockResolvedValue({ ctx: ctxOf(T_A), actor: admin(null) });
    await expect(dealsScope(new Headers())).resolves.toBeNull();

    const readOnly = { tenantId: T_A, write: false } as NonNullable<
      Actor["viewAs"]
    >;
    requestScope.mockResolvedValue({ ctx: ctxOf(T_A), actor: admin(readOnly) });
    await expect(dealsScope(new Headers(), "read")).resolves.toEqual(
      ctxOf(T_A),
    );
    await expect(dealsScope(new Headers(), "write")).resolves.toBeNull();

    const writable = { tenantId: T_A, write: true } as NonNullable<
      Actor["viewAs"]
    >;
    requestScope.mockResolvedValue({ ctx: ctxOf(T_A), actor: admin(writable) });
    await expect(dealsScope(new Headers(), "write")).resolves.toEqual(
      ctxOf(T_A),
    );

    // A view-as session for tenant B never opens tenant A.
    const other = { tenantId: T_B, write: true } as NonNullable<
      Actor["viewAs"]
    >;
    requestScope.mockResolvedValue({ ctx: ctxOf(T_A), actor: admin(other) });
    await expect(dealsScope(new Headers(), "read")).resolves.toBeNull();
  });
});
