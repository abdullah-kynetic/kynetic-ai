import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN, CLIENT, VA, blockNetwork, fakeTx } from "./helpers/fakes";

const h = vi.hoisted(() => ({
  apiOn: true,
  rows: [] as unknown[],
  statements: 0,
  owner: true,
  agencyTx: undefined as unknown,
}));
vi.mock("@/server/env", () => ({
  getEnv: () => ({ COMMAND_CENTER_ENABLED: true }),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({ fake: "db" }) }));
vi.mock("@/server/service-auth/authenticate", () => ({
  serviceApiEnabled: async () => h.apiOn,
}));
vi.mock("@/server/admin/admin-api-keys", () => ({
  isAdminKeyOwner: async () => h.owner,
}));
vi.mock("@/server/agency", () => ({
  inAgency: async (_c: unknown, fn: (tx: unknown, t: string) => unknown) =>
    fn(h.agencyTx, "00000000-0000-4000-8000-0000000000d4"),
}));

import {
  AGENT_SCOPE,
  authenticateAgentToken,
  generateAgentToken,
  issueAgentToken,
  listAgentTokens,
  parseAgentToken,
  revokeAgentToken,
} from "@/server/command-center/agent-auth";
import { hashSecret } from "@/server/service-auth/token";

const db = {
  execute: async () => {
    h.statements += 1;
    return h.rows;
  },
} as never;

const row = (token: string, over: Record<string, unknown> = {}) => ({
  id: "00000000-0000-4000-8000-0000000000f6",
  tenant_id: "00000000-0000-4000-8000-0000000000d4",
  agent_name: "Synthetic Agent",
  key_hash: hashSecret(token.split("_")[2]!),
  scopes: ["tasks"],
  revoked_at: null,
  ...over,
});

let fetchSpy: ReturnType<typeof blockNetwork>;
beforeEach(() => {
  Object.assign(h, { apiOn: true, rows: [], statements: 0, owner: true });
  fetchSpy = blockNetwork();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("authenticateAgentToken", () => {
  it("accepts a valid synthetic token, returns the tenant from the row and touches last-used", async () => {
    const t = generateAgentToken();
    h.rows = [row(t.token)];
    const ctx = await authenticateAgentToken(`Bearer ${t.token}`, {
      db,
      requiredScope: AGENT_SCOPE,
    });
    expect(ctx).toEqual({
      tokenId: "00000000-0000-4000-8000-0000000000f6",
      tenantId: "00000000-0000-4000-8000-0000000000d4",
      agentName: "Synthetic Agent",
      scopes: ["tasks"],
    });
    expect(h.statements).toBe(2); // lookup + touch
  });

  it.each([
    undefined,
    null,
    "",
    "Bearer",
    "Bearer ",
    "Token abc",
    "Bearer nonsense",
  ])(
    "returns null for header %j without touching the database",
    async (header) => {
      expect(await authenticateAgentToken(header as never, { db })).toBeNull();
      expect(h.statements).toBe(0);
    },
  );

  it("returns null for unknown, wrong-secret, revoked, wrong-scope and stop-all cases, and never touches", async () => {
    const t = generateAgentToken();
    const auth = `Bearer ${t.token}`;
    h.rows = [];
    expect(await authenticateAgentToken(auth, { db })).toBeNull();
    h.rows = [row(t.token, { key_hash: hashSecret("f".repeat(64)) })];
    expect(await authenticateAgentToken(auth, { db })).toBeNull();
    h.rows = [row(t.token, { revoked_at: "2026-12-01T00:00:00Z" })];
    expect(await authenticateAgentToken(auth, { db })).toBeNull();
    h.rows = [row(t.token, { scopes: ["billing"] })];
    expect(
      await authenticateAgentToken(auth, { db, requiredScope: AGENT_SCOPE }),
    ).toBeNull();
    // 4 lookups, no touch statements for any refusal.
    expect(h.statements).toBe(4);
    h.statements = 0;
    h.rows = [row(t.token)];
    h.apiOn = false;
    expect(await authenticateAgentToken(auth, { db })).toBeNull();
    expect(h.statements).toBe(0);
  });

  it("does not check scope when none is required", async () => {
    const t = generateAgentToken();
    h.rows = [row(t.token, { scopes: ["billing"] })];
    expect(
      await authenticateAgentToken(`Bearer ${t.token}`, { db }),
    ).not.toBeNull();
  });
});

describe("token generation", () => {
  it("stores only the hash of the secret and the prefix", () => {
    const t = generateAgentToken();
    const parsed = parseAgentToken(t.token)!;
    expect(parsed.keyHash).toBe(hashSecret(t.token.split("_")[2]!));
    expect(parsed.prefix).toBe(t.prefix);
  });
});

describe("owner-only token management", () => {
  const insertTx = (liveRows: unknown[]) =>
    fakeTx([liveRows, [{ id: "new-id" }]]);

  it.each([
    ["admin who is not the key owner", ADMIN],
    ["VA", VA],
    ["client user", CLIENT],
  ])("refuses every management call for a %s", async (_n, caller) => {
    h.owner = false;
    h.agencyTx = fakeTx([[]]).tx;
    await expect(listAgentTokens(caller)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(issueAgentToken(caller, "Agent One")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(revokeAgentToken(caller, "x")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("issues a token for the owner and returns the raw token once", async () => {
    h.agencyTx = insertTx([]).tx;
    const out = await issueAgentToken(ADMIN, "Agent One");
    expect(out.id).toBe("new-id");
    expect(out.token).toMatch(/^kcc_[0-9a-f]{16}_[0-9a-f]{64}$/);
  });

  it.each(["", " ", "-bad", "a".repeat(41), "bad/name", "semi;colon"])(
    "rejects agent name %j",
    async (name) => {
      h.agencyTx = insertTx([]).tx;
      await expect(issueAgentToken(ADMIN, name)).rejects.toMatchObject({
        code: "VALIDATION_FAILED",
      });
    },
  );

  it("refuses a second live token for the same agent name (CONFLICT)", async () => {
    h.agencyTx = insertTx([{ id: "live" }]).tx;
    await expect(issueAgentToken(ADMIN, "Agent One")).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("revoke reports whether a live token was revoked", async () => {
    h.agencyTx = fakeTx([[{ id: "x" }]]).tx;
    expect(await revokeAgentToken(ADMIN, "x")).toBe(true);
    h.agencyTx = fakeTx([[]]).tx;
    expect(await revokeAgentToken(ADMIN, "x")).toBe(false);
  });
});
