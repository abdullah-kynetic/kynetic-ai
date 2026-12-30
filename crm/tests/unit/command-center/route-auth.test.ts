import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blockNetwork } from "./helpers/fakes";

const h = vi.hoisted(() => ({
  on: true,
  rows: [] as unknown[],
  apiOn: true,
  limit: { allowed: true, retryAfterSeconds: 0 } as {
    allowed: boolean;
    retryAfterSeconds: number;
  },
  rateSubjects: [] as unknown[],
  rateRules: [] as unknown[],
  executed: 0,
}));
vi.mock("@/server/env", () => ({
  getEnv: () => ({ COMMAND_CENTER_ENABLED: h.on }),
}));
vi.mock("@/server/db/client", () => ({
  getDb: () => ({
    execute: async () => {
      h.executed += 1;
      return h.rows;
    },
  }),
}));
vi.mock("@/server/service-auth/authenticate", () => ({
  serviceApiEnabled: async () => h.apiOn,
}));
vi.mock("@/server/security/rate-limit", () => ({
  RATE_LIMITS: {
    serviceRead: { name: "service_read" },
    serviceWrite: { name: "service_write" },
  },
  consumeRateLimit: vi.fn(
    async (_db: unknown, rule: unknown, subject: unknown) => {
      h.rateRules.push(rule);
      h.rateSubjects.push(subject);
      return h.limit;
    },
  ),
}));

import { generateAgentToken } from "@/server/command-center/agent-auth";
import { withAgentAuth } from "@/server/command-center/route-auth";
import { hashSecret } from "@/server/service-auth/token";

const TENANT = "00000000-0000-4000-8000-0000000000d4";
const TOKEN_ID = "00000000-0000-4000-8000-0000000000f6";
const SECRET_TASK = { id: "task-1", title: "SECRET synthetic task title" };

function liveRow(token: string, over: Record<string, unknown> = {}) {
  const secret = token.split("_")[2]!;
  return {
    id: TOKEN_ID,
    tenant_id: TENANT,
    agent_name: "Synthetic Agent",
    key_hash: hashSecret(secret),
    scopes: ["tasks"],
    revoked_at: null,
    ...over,
  };
}

const handler = vi.fn(async () => Response.json({ tasks: [SECRET_TASK] }));
const route = withAgentAuth(handler);
const call = (auth?: string, method = "GET") =>
  route(
    new Request("https://portal.example.test/api/command-center/tasks", {
      method,
      headers: auth ? { authorization: auth } : {},
    }),
  );

let fetchSpy: ReturnType<typeof blockNetwork>;
beforeEach(() => {
  Object.assign(h, {
    on: true,
    rows: [],
    apiOn: true,
    limit: { allowed: true, retryAfterSeconds: 0 },
    rateSubjects: [],
    rateRules: [],
    executed: 0,
  });
  handler.mockClear();
  fetchSpy = blockNetwork();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

async function expectDenied(res: Response, status: number) {
  expect(res.status).toBe(status);
  expect(handler).not.toHaveBeenCalled();
  expect(await res.text()).not.toContain("SECRET");
  expect(res.headers.get("cache-control")).toBe("no-store");
}

describe("withAgentAuth", () => {
  it("lets a valid synthetic token through and hands the handler the verified agent", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token)];
    const res = await call(`Bearer ${t.token}`);
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    const agent = (
      handler.mock.calls[0] as unknown as [Request, { tenantId: string }]
    )[1];
    expect(agent).toMatchObject({
      tokenId: TOKEN_ID,
      tenantId: TENANT,
      agentName: "Synthetic Agent",
    });
  });

  it("answers an anonymous caller 401 with no task data and a Bearer challenge", async () => {
    const res = await call();
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    expect(await res.clone().json()).toEqual({ error: "unauthorized" });
    await expectDenied(res, 401);
    expect(h.executed).toBe(0);
  });

  it.each([
    ["not a bearer header", "Basic abc"],
    ["malformed token", "Bearer kcc_short"],
    ["a client token", `Bearer kst_${"a".repeat(16)}_${"b".repeat(64)}`],
    ["an admin key", `Bearer kad_${"a".repeat(16)}_${"b".repeat(64)}`],
  ])("rejects %s with 401 and runs nothing", async (_n, auth) => {
    await expectDenied(await call(auth), 401);
    expect(h.executed).toBe(0);
  });

  it("rejects an unknown prefix (no row) with the same 401", async () => {
    const t = generateAgentToken();
    h.rows = [];
    await expectDenied(await call(`Bearer ${t.token}`), 401);
  });

  it("rejects a right prefix with the wrong secret", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token, { key_hash: hashSecret("0".repeat(64)) })];
    await expectDenied(await call(`Bearer ${t.token}`), 401);
  });

  it("rejects a revoked token", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token, { revoked_at: "2026-12-01T00:00:00Z" })];
    await expectDenied(await call(`Bearer ${t.token}`), 401);
  });

  it("rejects a token that lacks the tasks scope", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token, { scopes: ["other"] })];
    await expectDenied(await call(`Bearer ${t.token}`), 401);
  });

  it("rejects a valid token when the owner stop-all switch (service API) is off", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token)];
    h.apiOn = false;
    await expectDenied(await call(`Bearer ${t.token}`), 401);
  });

  it("is a 404 with the flag off, before any authentication or database read", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token)];
    h.on = false;
    await expectDenied(await call(`Bearer ${t.token}`), 404);
    expect(h.executed).toBe(0);
    expect(h.rateSubjects).toEqual([]);
  });

  it("rate limits per token id: reads use the read rule, writes the write rule", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token)];
    await call(`Bearer ${t.token}`, "GET");
    await call(`Bearer ${t.token}`, "POST");
    expect(h.rateRules).toEqual([
      { name: "service_read" },
      { name: "service_write" },
    ]);
    expect(h.rateSubjects).toEqual([TOKEN_ID, TOKEN_ID]);
  });

  it("answers 429 and does not run the handler when over the limit", async () => {
    const t = generateAgentToken();
    h.rows = [liveRow(t.token)];
    h.limit = { allowed: false, retryAfterSeconds: 30 };
    const res = await call(`Bearer ${t.token}`);
    expect(res.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  });
});
