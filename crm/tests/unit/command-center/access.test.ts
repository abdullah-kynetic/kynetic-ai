import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN,
  CLIENT,
  TASK_ID,
  TENANT,
  VA,
  blockNetwork,
  fakeTx,
  taskRow,
} from "./helpers/fakes";

// Synthetic environment: the flag is the only env value the code under test reads, and it is faked.
const flag = vi.hoisted(() => ({ on: true }));
vi.mock("@/server/env", () => ({
  getEnv: () => ({ COMMAND_CENTER_ENABLED: flag.on }),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({ fake: "db" }) }));
// inAgency / withTenant normally open a database transaction. Here they hand fn a fake tx.
const state = vi.hoisted(() => ({
  tx: undefined as unknown,
  tenantArgs: [] as unknown[],
}));
vi.mock("@/server/agency", () => ({
  inAgency: vi.fn(
    async (_c: unknown, fn: (tx: unknown, t: string) => unknown) =>
      fn(state.tx, "00000000-0000-4000-8000-0000000000d4"),
  ),
}));
vi.mock("@/server/tenancy", () => ({
  withTenant: vi.fn(async (ctx: unknown, fn: (tx: unknown) => unknown) => {
    state.tenantArgs.push(ctx);
    return fn(state.tx);
  }),
}));

import {
  asAdmin,
  asAgent,
  commandCenterEnabled,
} from "@/server/command-center/access";
import { getTask } from "@/server/command-center/service";
import { AppError } from "@/server/errors";

let fetchSpy: ReturnType<typeof blockNetwork>;
beforeEach(() => {
  flag.on = true;
  state.tenantArgs = [];
  fetchSpy = blockNetwork();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("asAdmin", () => {
  it("lets an admin read a synthetic task, as that admin", async () => {
    const { tx } = fakeTx([
      [{ name: "Synthetic Admin", email: "admin@example.test" }],
      [taskRow()],
    ]);
    state.tx = tx;
    const out = await asAdmin(ADMIN, async (t, tenantId, actor) => ({
      actor,
      tenantId,
      task: (await getTask(t, TASK_ID, new Date("2026-12-24T16:00:00Z"))).view,
    }));
    expect(out.tenantId).toBe(TENANT);
    expect(out.actor).toEqual({
      kind: "user",
      userId: ADMIN.id,
      label: "Synthetic Admin",
    });
    expect(out.task.title).toBe("Synthetic task");
  });

  it('falls back to the email, then to "Admin", for the actor label', async () => {
    state.tx = fakeTx([[{ name: "  ", email: "a@example.test" }]]).tx;
    expect(await asAdmin(ADMIN, async (_t, _i, a) => a.label)).toBe(
      "a@example.test",
    );
    state.tx = fakeTx([[]]).tx;
    expect(await asAdmin(ADMIN, async (_t, _i, a) => a.label)).toBe("Admin");
  });

  it("truncates a very long label to 80 characters", async () => {
    state.tx = fakeTx([
      [{ name: "x".repeat(200), email: "a@example.test" }],
    ]).tx;
    expect((await asAdmin(ADMIN, async (_t, _i, a) => a.label)).length).toBe(
      80,
    );
  });

  it.each([
    ["a VA (staff, not admin)", VA],
    ["a non-admin client user", CLIENT],
  ])(
    "refuses %s with FORBIDDEN and never runs the callback or reads data",
    async (_n, caller) => {
      const { tx, calls } = fakeTx([[taskRow()]]);
      state.tx = tx;
      const fn = vi.fn();
      await expect(asAdmin(caller, fn)).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
      expect(fn).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
    },
  );

  it("does not exist (NOT_FOUND) when the flag is off, even for an admin", async () => {
    flag.on = false;
    const { calls } = fakeTx([]);
    const fn = vi.fn();
    const err = (await asAdmin(ADMIN, fn).catch((e: unknown) => e)) as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("NOT_FOUND");
    expect(fn).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("checks the flag before the role: a non-admin sees NOT_FOUND, not FORBIDDEN, when off", async () => {
    flag.on = false;
    await expect(asAdmin(CLIENT, vi.fn())).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("asAgent", () => {
  const agent = {
    tokenId: "00000000-0000-4000-8000-0000000000f6",
    tenantId: TENANT,
    agentName: "Synthetic Agent",
    scopes: ["tasks"],
  };

  it("pins the tenant from the token row with the system role and labels the actor as the agent", async () => {
    state.tx = fakeTx([]).tx;
    const actor = await asAgent(agent, async (_t, tenantId, a) => ({
      tenantId,
      a,
    }));
    expect(actor.tenantId).toBe(TENANT);
    expect(actor.a).toEqual({
      kind: "agent",
      agentId: agent.tokenId,
      label: "Synthetic Agent",
    });
    expect(state.tenantArgs).toEqual([{ tenantId: TENANT, role: "system" }]);
  });

  it("is NOT_FOUND when the flag is off", async () => {
    flag.on = false;
    const fn = vi.fn();
    await expect(asAgent(agent, fn)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(fn).not.toHaveBeenCalled();
    expect(state.tenantArgs).toEqual([]);
  });
});

describe("commandCenterEnabled", () => {
  it("is true only for a real boolean true", () => {
    flag.on = true;
    expect(commandCenterEnabled()).toBe(true);
    flag.on = false;
    expect(commandCenterEnabled()).toBe(false);
    flag.on = undefined as never;
    expect(commandCenterEnabled()).toBe(false);
  });
});
