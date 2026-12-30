import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import net from "node:net";
import {
  ENDED_MESSAGE,
  DEMO_TTL_DAYS,
} from "@/server/demo-generator/constants";
import {
  defaultExpiry,
  linkState,
  newShareToken,
  parseShareKey,
  shareKey,
  tokensMatch,
} from "@/server/demo-generator/share";
import { lookupShare, revokeDemo } from "@/server/demo-generator/store";

// Offline tests (KOS-116). Synthetic data only. Any network attempt fails the test.
const netCalls: string[] = [];
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (u: unknown) => {
      netCalls.push(`fetch ${String(u)}`);
      throw new Error("network blocked in offline test");
    }),
  );
  vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function () {
    netCalls.push("socket");
    throw new Error("network blocked in offline test");
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  expect(netCalls).toEqual([]);
});

const T0 = new Date("2026-12-01T00:00:00Z");
const DAY = 86_400_000;

describe("share link state with a fixed clock", () => {
  const exp = defaultExpiry(T0);
  it("default expiry is exactly the TTL after the start", () => {
    expect(exp.getTime() - T0.getTime()).toBe(DEMO_TTL_DAYS * DAY);
  });
  it("is live before expiry, expired at and after expiry", () => {
    const d = { expiresAt: exp, revokedAt: null };
    expect(linkState(d, new Date(exp.getTime() - 1))).toBe("live");
    expect(linkState(d, exp)).toBe("expired");
    expect(linkState(d, new Date(exp.getTime() + DAY))).toBe("expired");
  });
  it("revocation wins over a still-valid expiry, and un-revoking restores it", () => {
    const now = new Date(T0.getTime() + DAY);
    expect(linkState({ expiresAt: exp, revokedAt: now }, now)).toBe("revoked");
    expect(linkState({ expiresAt: exp, revokedAt: null }, now)).toBe("live");
  });
  it("accepts ISO strings as well as dates", () => {
    expect(
      linkState({ expiresAt: exp.toISOString(), revokedAt: null }, T0),
    ).toBe("live");
  });
  it("a custom shorter expiry is respected", () => {
    expect(
      linkState(
        { expiresAt: defaultExpiry(T0, 1), revokedAt: null },
        new Date(T0.getTime() + 2 * DAY),
      ),
    ).toBe("expired");
  });
});

describe("share key parsing and token matching", () => {
  const t = newShareToken();
  it("round-trips and rejects malformed keys", () => {
    expect(parseShareKey(shareKey("acme-remodel", t))).toEqual({
      slug: "acme-remodel",
      token: t,
    });
    for (const bad of [
      "",
      "acme",
      `acme-${t.slice(1)}`,
      `acme-${t.toUpperCase()}`,
      `ac-${"g".repeat(32)}`,
      `../x-${t}`,
    ])
      expect(parseShareKey(bad)).toBeNull();
  });
  it("tokens are unique and compare in constant-length form", () => {
    const u = newShareToken();
    expect(u).not.toBe(t);
    expect(tokensMatch(t, t)).toBe(true);
    expect(tokensMatch(t, u)).toBe(false);
    expect(tokensMatch(t, t.slice(0, 31))).toBe(false);
    expect(tokensMatch(t, "")).toBe(false);
  });
});

// Fake Tx: emulates tx.select().from().where(eq(slug, x)).limit(1) and tx.update().set().where(eq(id, x)).
type Row = Record<string, unknown>;
function paramValues(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== "object") return;
    const o = n as {
      queryChunks?: unknown[];
      value?: unknown;
      constructor?: { name?: string };
    };
    if (o.constructor?.name === "Param") out.push(o.value);
    o.queryChunks?.forEach(walk);
  };
  walk(cond);
  return out;
}
function fakeTx(rows: Row[]) {
  const queries: unknown[] = [];
  const tx = {
    select: () => ({
      from: () => ({
        where: (cond: unknown) => ({
          limit: async () => {
            const [v] = paramValues(cond);
            queries.push(v);
            return rows.filter((r) => r.slug === v);
          },
        }),
      }),
    }),
    update: () => ({
      set: (patch: Row) => ({
        where: async (cond: unknown) => {
          const [v] = paramValues(cond);
          rows
            .filter((r) => r.id === v)
            .forEach((r) => Object.assign(r, patch));
        },
      }),
    }),
  };
  return { tx: tx as never, queries };
}

const outputsFor = (name: string) => ({ name }); // not schema-valid on purpose, see "ready but invalid"
function demoRow(slug: string, tenant: string, over: Row = {}): Row {
  return {
    id: `id-${slug}`,
    tenantId: tenant,
    slug,
    shareToken: newShareToken(),
    status: "ready",
    expiresAt: defaultExpiry(T0).toISOString(),
    revokedAt: null,
    outputs: outputsFor(slug),
    customValues: { synthetic: slug },
    ...over,
  };
}

describe("lookupShare with a fake transaction", () => {
  it("unknown slug and wrong token both look like not_found", async () => {
    const a = demoRow("alpha-co", "tenant-a");
    const { tx } = fakeTx([a]);
    expect(
      await lookupShare(tx, "nope-co", a.shareToken as string, T0),
    ).toEqual({ kind: "not_found" });
    expect(await lookupShare(tx, "alpha-co", newShareToken(), T0)).toEqual({
      kind: "not_found",
    });
  });
  it("refuses after expiry and after revocation (ended), before expiry does not say ended", async () => {
    const a = demoRow("alpha-co", "tenant-a");
    const { tx } = fakeTx([a]);
    const tok = a.shareToken as string;
    const before = await lookupShare(
      tx,
      "alpha-co",
      tok,
      new Date(T0.getTime() + DAY),
    );
    expect(before.kind).not.toBe("ended");
    expect(await lookupShare(tx, "alpha-co", tok, defaultExpiry(T0))).toEqual({
      kind: "ended",
    });
    await revokeDemo(tx, "id-alpha-co", new Date(T0.getTime() + DAY));
    expect(a.revokedAt).toBe(new Date(T0.getTime() + DAY).toISOString());
    expect(
      await lookupShare(tx, "alpha-co", tok, new Date(T0.getTime() + DAY)),
    ).toEqual({ kind: "ended" });
  });
  it("archived and expired statuses end the link even inside the time window", async () => {
    for (const status of ["archived", "expired"]) {
      const a = demoRow("alpha-co", "tenant-a", { status });
      const { tx } = fakeTx([a]);
      expect(
        await lookupShare(tx, "alpha-co", a.shareToken as string, T0),
      ).toEqual({ kind: "ended" });
    }
  });
  it("a live link that is not ready or has invalid outputs is not_found, not ended", async () => {
    const a = demoRow("alpha-co", "tenant-a", { status: "queued" });
    const b = demoRow("beta-co", "tenant-b"); // status ready, outputs fail the schema
    const { tx } = fakeTx([a, b]);
    expect(
      await lookupShare(tx, "alpha-co", a.shareToken as string, T0),
    ).toEqual({ kind: "not_found" });
    expect(
      await lookupShare(tx, "beta-co", b.shareToken as string, T0),
    ).toEqual({ kind: "not_found" });
  });
  it("two tenants never mix: each token opens only its own slug, and revoking one leaves the other", async () => {
    const a = demoRow("alpha-co", "tenant-a");
    const b = demoRow("beta-co", "tenant-b");
    const { tx, queries } = fakeTx([a, b]);
    const ta = a.shareToken as string;
    const tb = b.shareToken as string;
    expect(ta).not.toBe(tb);
    // cross use of tokens fails
    expect(await lookupShare(tx, "alpha-co", tb, T0)).toEqual({
      kind: "not_found",
    });
    expect(await lookupShare(tx, "beta-co", ta, T0)).toEqual({
      kind: "not_found",
    });
    // lookups are scoped by the requested slug only
    expect(queries).toEqual(["alpha-co", "beta-co"]);
    await revokeDemo(tx, "id-alpha-co", T0);
    expect(await lookupShare(tx, "alpha-co", ta, T0)).toEqual({
      kind: "ended",
    });
    expect(a.revokedAt).not.toBeNull();
    expect(b.revokedAt).toBeNull();
    expect((await lookupShare(tx, "beta-co", tb, T0)).kind).not.toBe("ended");
  });
  it("ENDED_MESSAGE is the public wording for ended links", () => {
    expect(ENDED_MESSAGE).toBe("This demo has ended");
  });
});
