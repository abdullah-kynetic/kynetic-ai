import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TASK_ID,
  TENANT,
  blockNetwork,
  fakeTx,
  taskRow,
} from "./helpers/fakes";

vi.mock("@/server/env", () => ({
  getEnv: () => ({ COMMAND_CENTER_ENABLED: true }),
}));
vi.mock("@/server/db/client", () => ({ getDb: () => ({ fake: "db" }) }));

import {
  completeTask,
  createTask,
  deleteTask,
  getTask,
  listCompleted,
  listTasks,
  refillTemplates,
  reorderTasks,
  toTaskView,
  toTemplateView,
  updateTask,
} from "@/server/command-center/service";
import { SYSTEM_REFILL, type Actor } from "@/server/command-center/types";

const actor: Actor = { kind: "user", userId: "u1", label: "Synthetic Admin" };
// Thursday 2026-12-24 10:00 Chicago.
const NOW = new Date("2026-12-24T16:00:00Z");

let fetchSpy: ReturnType<typeof blockNetwork>;
beforeEach(() => {
  fetchSpy = blockNetwork();
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("toTaskView / toTemplateView", () => {
  it("marks an open task overdue only when its due day is before today (Chicago)", () => {
    expect(
      toTaskView(taskRow({ dueOn: "2026-12-23" }) as never, "2026-12-24")
        .overdue,
    ).toBe(true);
    expect(
      toTaskView(taskRow({ dueOn: "2026-12-24" }) as never, "2026-12-24")
        .overdue,
    ).toBe(false);
    expect(
      toTaskView(taskRow({ dueOn: null }) as never, "2026-12-24").overdue,
    ).toBe(false);
    expect(
      toTaskView(
        taskRow({ dueOn: "2026-12-01", status: "done" }) as never,
        "2026-12-24",
      ).overdue,
    ).toBe(false);
  });
  it("maps owner, link and repeating", () => {
    const v = toTaskView(
      taskRow({
        ownerKind: "agent",
        ownerAgent: "Bot",
        linkKind: "lead",
        linkId: "l1",
        linkLabel: null,
        templateId: "t1",
      }) as never,
      "2026-12-24",
    );
    expect(v.owner).toEqual({ kind: "agent", agent: "Bot" });
    expect(v.link).toEqual({ kind: "lead", id: "l1", label: "" });
    expect(v.repeating).toBe(true);
    // an agent owner with no name falls back to "me"
    expect(
      toTaskView(
        taskRow({ ownerKind: "agent", ownerAgent: null }) as never,
        "x",
      ).owner,
    ).toEqual({ kind: "me" });
  });
  it("copies template weekdays rather than aliasing them", () => {
    const weekdays = [1, 3];
    const v = toTemplateView({
      id: "t",
      title: "T",
      notes: "",
      priority: "normal",
      ownerKind: "me",
      ownerAgent: null,
      linkKind: null,
      linkId: null,
      linkLabel: null,
      cadence: "weekly",
      weekdays,
      monthDay: null,
      active: true,
      createdOn: "2026-12-01",
    } as never);
    expect(v.weekdays).toEqual([1, 3]);
    expect(v.weekdays).not.toBe(weekdays);
  });
});

describe("getTask", () => {
  it("is NOT_FOUND for a non-uuid id without querying", async () => {
    const { tx, calls } = fakeTx([[taskRow()]]);
    await expect(getTask(tx, "not-a-uuid")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(calls).toEqual([]);
  });
  it("is NOT_FOUND when the row is absent (another tenant or deleted: row-level security hides it)", async () => {
    await expect(getTask(fakeTx([[]]).tx, TASK_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("returns the view with overdue computed from the fixed clock", async () => {
    const { view } = await getTask(
      fakeTx([[taskRow({ dueOn: "2026-12-23" })]]).tx,
      TASK_ID,
      NOW,
    );
    expect(view.overdue).toBe(true);
  });
});

describe("listTasks", () => {
  it("groups by horizon, puts overdue first oldest-first, then saved order", async () => {
    const rows = [
      taskRow({ id: "a", horizon: "today", dueOn: "2026-12-24", sortOrder: 1 }),
      taskRow({ id: "b", horizon: "today", dueOn: "2026-12-22", sortOrder: 5 }),
      taskRow({ id: "c", horizon: "today", dueOn: "2026-12-20", sortOrder: 9 }),
      taskRow({ id: "d", horizon: "today", dueOn: null, sortOrder: 0 }),
      taskRow({ id: "e", horizon: "week", sortOrder: 1 }),
    ];
    const out = await listTasks(fakeTx([rows]).tx, NOW);
    expect(out.asOf).toBe("2026-12-24");
    expect(out.today.map((t) => t.id)).toEqual(["c", "b", "d", "a"]);
    expect(out.week.map((t) => t.id)).toEqual(["e"]);
    expect(out.month).toEqual([]);
  });
  it("is empty, with no error, when there are no tasks", async () => {
    expect(await listTasks(fakeTx([[]]).tx, NOW)).toEqual({
      today: [],
      week: [],
      month: [],
      asOf: "2026-12-24",
    });
  });
});

describe("listCompleted", () => {
  it("returns done rows as views", async () => {
    const out = await listCompleted(
      fakeTx([[taskRow({ status: "done" })]]).tx,
      { now: NOW },
    );
    expect(out).toHaveLength(1);
    expect(out[0]!.status).toBe("done");
  });
});

describe("createTask validation (rejected before any write)", () => {
  it.each([
    ["empty title", { title: "   " }],
    ["title too long", { title: "x".repeat(201) }],
    ["unknown key", { title: "ok", hacker: 1 }],
    ["bad horizon", { title: "ok", horizon: "year" }],
    ["bad due date", { title: "ok", dueOn: "2026-13-40" }],
    ["bad agent name", { title: "ok", owner: { kind: "agent", agent: "!!" } }],
    ["notes too long", { title: "ok", notes: "n".repeat(2001) }],
    ["non-object", "a string"],
  ])("rejects %s", async (_n, raw) => {
    const { tx, calls } = fakeTx([[taskRow()]]);
    await expect(createTask(tx, TENANT, actor, raw, NOW)).rejects.toMatchObject(
      { code: "VALIDATION_FAILED" },
    );
    expect(calls).toEqual([]);
  });

  it("creates with defaults and writes a change-log row naming the actor", async () => {
    const { tx, calls } = fakeTx([
      [{ max: 2 }],
      [taskRow({ title: "New one" })],
      [],
    ]);
    const v = await createTask(tx, TENANT, actor, { title: "New one" }, NOW);
    expect(v.title).toBe("New one");
    expect(calls).toEqual(["select", "insert", "insert"]); // sort order, task, event
  });
});

describe("updateTask", () => {
  it("rejects an empty patch", async () => {
    await expect(
      updateTask(fakeTx([]).tx, TENANT, actor, TASK_ID, {}, NOW),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
  it("completing an already-done task changes nothing and logs nothing", async () => {
    const { tx, calls } = fakeTx([[taskRow({ status: "done" })]]);
    const v = await completeTask(tx, TENANT, actor, TASK_ID, NOW);
    expect(v.status).toBe("done");
    expect(calls).toEqual(["select"]);
  });
  it("completing an open task updates and logs", async () => {
    const { tx, calls } = fakeTx([
      [taskRow()],
      [taskRow({ status: "done" })],
      [],
    ]);
    const v = await completeTask(tx, TENANT, actor, TASK_ID, NOW);
    expect(v.status).toBe("done");
    expect(calls).toEqual(["select", "update", "insert"]);
  });
});

describe("deleteTask / reorderTasks", () => {
  it("delete of a missing task is NOT_FOUND and writes nothing", async () => {
    const { tx, calls } = fakeTx([[]]);
    await expect(deleteTask(tx, TENANT, actor, TASK_ID)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(calls).toEqual(["select"]);
  });
  it.each([
    ["missing id", ["a"]],
    ["duplicate id", ["a", "a"]],
    ["foreign id", ["a", "z"]],
    ["extra id", ["a", "b", "c"]],
  ])("reorder rejects %s", async (_n, ids) => {
    const { tx, calls } = fakeTx([[{ id: "a" }, { id: "b" }]]);
    await expect(
      reorderTasks(tx, TENANT, actor, "today", ids),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(calls).toEqual(["select"]);
  });
  it("reorder with the exact set writes one update per id and one log row", async () => {
    const { tx, calls } = fakeTx([[{ id: "a" }, { id: "b" }], [], [], []]);
    await reorderTasks(tx, TENANT, actor, "today", ["b", "a"]);
    expect(calls).toEqual(["select", "update", "update", "insert"]);
  });
});

describe("refillTemplates (fixed clock)", () => {
  const tpl = (over: Record<string, unknown>) => ({
    id: "t1",
    title: "Repeat",
    notes: "",
    priority: "normal",
    ownerKind: "me",
    ownerAgent: null,
    linkKind: null,
    linkId: null,
    linkLabel: null,
    cadence: "daily",
    weekdays: [],
    monthDay: null,
    active: true,
    createdOn: "2026-12-01",
    lastPeriodStart: null,
    ...over,
  });

  it("makes nothing when there are no active templates", async () => {
    const { tx, calls } = fakeTx([[]]);
    expect(await refillTemplates(tx, TENANT, NOW)).toBe(0);
    expect(calls).toEqual(["select"]);
  });
  it("makes nothing and writes nothing when today is already filled", async () => {
    const { tx, calls } = fakeTx([[tpl({ lastPeriodStart: "2026-12-24" })]]);
    expect(await refillTemplates(tx, TENANT, NOW)).toBe(0);
    expect(calls).toEqual(["select"]);
  });
  it("makes one daily task, logs a refill by the system actor, and records the period", async () => {
    // select templates, [sortOrder select, insert returning, event insert], update template
    const { tx, calls } = fakeTx([
      [tpl({})],
      [{ max: 0 }],
      [{ id: "new" }],
      [],
      [],
    ]);
    expect(await refillTemplates(tx, TENANT, NOW)).toBe(1);
    expect(calls).toEqual(["select", "select", "insert", "insert", "update"]);
    expect(SYSTEM_REFILL.kind).toBe("system");
  });
  it("counts only rows actually inserted (a conflict on the unique copy makes none)", async () => {
    const { tx } = fakeTx([[tpl({})], [{ max: 0 }], [], []]);
    expect(await refillTemplates(tx, TENANT, NOW)).toBe(0);
  });
  it("uses the Chicago day, not the UTC day, at the boundary", async () => {
    // 2026-12-25T05:59Z is still Dec 24 in Chicago, so a template filled for Dec 24 makes nothing.
    const { tx, calls } = fakeTx([[tpl({ lastPeriodStart: "2026-12-24" })]]);
    expect(
      await refillTemplates(tx, TENANT, new Date("2026-12-25T05:59:00Z")),
    ).toBe(0);
    expect(calls).toEqual(["select"]);
  });
});
