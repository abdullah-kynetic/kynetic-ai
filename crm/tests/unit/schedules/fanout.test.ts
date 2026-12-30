import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Ctx = { tenantId?: string; role?: string };

const state = {
  tenantRows: [] as Array<{
    tenant_id: string;
    timezone: string;
    report_day: number | string;
  }>,
  reports: {} as Record<string, Array<{ status: string }>>,
  tenantSettings: {} as Record<string, { weeklyEmailEnabled: boolean }>,
  failTenantReads: new Set<string>(),
  listPurposes: [] as string[],
  tenantCtxs: [] as Ctx[],
  systemCalls: 0,
};

vi.mock("@/server/tenancy", () => ({
  withSystem: async (fn: (tx: unknown) => Promise<unknown>) => {
    state.systemCalls += 1;
    const tx = {
      execute: async (query: { queryChunks?: unknown[] }) => {
        // The purpose is the bound parameter of list_schedule_tenants(...)
        const chunks = (query.queryChunks ?? []) as unknown[];
        const param = chunks.find((c) => c === "metrics" || c === "retention");
        state.listPurposes.push(String(param));
        return state.tenantRows;
      },
    };
    return fn(tx);
  },
  withTenant: async (ctx: Ctx, fn: (tx: unknown) => Promise<unknown>) => {
    state.tenantCtxs.push(ctx);
    const id = ctx.tenantId as string;
    if (state.failTenantReads.has(id)) throw new Error(`read failed for ${id}`);
    const rows = state.reports[id] ?? [];
    const tx = {
      select: () => ({
        from: () => ({
          limit: async () => rows.slice(0, 1),
          where: () => ({ limit: async () => rows.slice(0, 1) }),
        }),
      }),
    };
    return fn(tx);
  },
}));

const jobs = vi.hoisted(() => ({
  registered: [] as string[],
  scheduled: [] as unknown[][],
  handlers: {} as Record<string, () => Promise<void>>,
}));
vi.mock("@/server/jobs", () => ({
  enqueue: vi.fn(async () => {
    throw new Error("real enqueue must not be reached in offline tests");
  }),
  registerWorker: vi.fn(async (queue: string, handler: () => Promise<void>) => {
    jobs.registered.push(queue);
    jobs.handlers[queue] = handler;
  }),
  scheduleRecurring: vi.fn(async (...args: unknown[]) => {
    jobs.scheduled.push(args);
  }),
}));

import {
  METRICS_FANOUT_CRON,
  REPORT_FANOUT_CRON,
  USAGE_FANOUT_CRON,
  WEEKLY_EMAIL_FANOUT_CRON,
  listRetentionTenants,
  listScheduledTenants,
  registerScheduleWorkers,
  runMetricsFanout,
  runReportFanout,
  runUsageFanout,
  runWeeklyEmailFanout,
  scheduleTenantJobs,
} from "@/server/schedules";
import { sendWeeklyClientEmail } from "@/server/reports/weekly-email";

const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b2";

type Sent = {
  queue: string;
  payload: Record<string, unknown>;
  singletonKey: string;
};

/** In-memory stand-in for pg-boss: a repeated singletonKey returns null and creates no job. */
function fakeQueue(
  opts: { failFor?: (payload: Record<string, unknown>) => boolean } = {},
) {
  const jobsByKey = new Map<string, Sent>();
  const attempts: Sent[] = [];
  const send = vi.fn(
    async (queue: string, payload: object, extra: { singletonKey: string }) => {
      const entry = {
        queue,
        payload: payload as Record<string, unknown>,
        ...extra,
      };
      attempts.push(entry);
      if (opts.failFor?.(entry.payload)) throw new Error("queue unavailable");
      const key = `${queue}:${extra.singletonKey}`;
      if (jobsByKey.has(key)) return null;
      jobsByKey.set(key, entry);
      return `job-${jobsByKey.size}`;
    },
  );
  return { send, jobs: () => [...jobsByKey.values()], attempts };
}

const fetchSpy = vi.fn(() => {
  throw new Error("unmocked network call attempted");
});

beforeEach(() => {
  vi.stubGlobal("fetch", fetchSpy);
  state.tenantRows = [
    { tenant_id: A, timezone: "UTC", report_day: 5 },
    { tenant_id: B, timezone: "America/Los_Angeles", report_day: "5" },
  ];
  state.reports = {};
  state.tenantSettings = {};
  state.failTenantReads = new Set();
  state.listPurposes = [];
  state.tenantCtxs = [];
  state.systemCalls = 0;
  jobs.registered.length = 0;
  jobs.scheduled.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  expect(fetchSpy).not.toHaveBeenCalled();
  fetchSpy.mockClear();
});

describe("tenant listing", () => {
  it("maps rows and coerces report_day to a number, with the right purpose", async () => {
    expect(await listScheduledTenants()).toEqual([
      { tenantId: A, timezone: "UTC", reportDay: 5 },
      { tenantId: B, timezone: "America/Los_Angeles", reportDay: 5 },
    ]);
    await listRetentionTenants();
    expect(state.listPurposes).toEqual(["metrics", "retention"]);
  });
});

describe("runMetricsFanout and runUsageFanout", () => {
  const now = new Date("2026-11-05T18:00:00Z");

  it("queues today and yesterday per tenant, with deterministic singleton keys", async () => {
    const q = fakeQueue();
    expect(await runMetricsFanout({ now, send: q.send })).toEqual({
      queued: 4,
    });
    expect(q.jobs().map((j) => j.singletonKey)).toEqual([
      `metrics/${A}/2026-11-05`,
      `metrics/${A}/2026-11-04`,
      `metrics/${B}/2026-11-05`,
      `metrics/${B}/2026-11-04`,
    ]);
    for (const j of q.jobs()) expect(j.queue).toBe("metrics.daily");
  });

  it("running the same synthetic schedule twice does not duplicate a job", async () => {
    const q = fakeQueue();
    await runMetricsFanout({ now, send: q.send });
    const second = await runMetricsFanout({ now, send: q.send });
    expect(second).toEqual({ queued: 0 });
    expect(q.jobs()).toHaveLength(4);
    expect(q.attempts).toHaveLength(8);
    const usage = fakeQueue();
    await runUsageFanout({ now, send: usage.send });
    expect(await runUsageFanout({ now, send: usage.send })).toEqual({
      queued: 0,
    });
    expect(usage.jobs()).toHaveLength(4);
    expect(usage.jobs()[0]).toMatchObject({
      queue: "usage.daily",
      singletonKey: `usage/${A}/2026-11-05`,
    });
  });

  it("a later tick on the next UTC day adds only the new day", async () => {
    const q = fakeQueue();
    await runMetricsFanout({ now, send: q.send });
    const next = await runMetricsFanout({
      now: new Date("2026-11-06T00:05:00Z"),
      send: q.send,
    });
    expect(next).toEqual({ queued: 2 }); // 11-06 for each tenant; 11-05 already queued
  });

  it("each payload carries only its own tenant id", async () => {
    const q = fakeQueue();
    await runMetricsFanout({ now, send: q.send });
    for (const j of q.jobs()) {
      const key = j.singletonKey as string;
      expect(key).toContain(String(j.payload.tenantId));
      expect(Object.keys(j.payload).sort()).toEqual(["day", "tenantId"]);
    }
  });

  it("queues nothing when there are no operating tenants", async () => {
    state.tenantRows = [];
    const q = fakeQueue();
    expect(await runMetricsFanout({ now, send: q.send })).toEqual({
      queued: 0,
    });
    expect(q.send).not.toHaveBeenCalled();
  });

  it("uses the fake system clock when now is omitted", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-02-01T00:30:00Z"));
    const q = fakeQueue();
    await runMetricsFanout({ send: q.send });
    expect(q.jobs().map((j) => j.payload.day)).toEqual([
      "2026-02-01",
      "2026-01-31",
      "2026-02-01",
      "2026-01-31",
    ]);
  });

  it("is offline: output does not depend on OUTBOUND_ENABLED or PROVIDER_MODE", async () => {
    const before = { ...process.env };
    process.env.OUTBOUND_ENABLED = "false";
    process.env.PROVIDER_MODE = "stub";
    const off = fakeQueue();
    await runMetricsFanout({ now, send: off.send });
    process.env.OUTBOUND_ENABLED = "true";
    const on = fakeQueue();
    await runMetricsFanout({ now, send: on.send });
    expect(on.jobs()).toEqual(off.jobs());
    process.env.OUTBOUND_ENABLED = before.OUTBOUND_ENABLED;
    process.env.PROVIDER_MODE = before.PROVIDER_MODE;
    if (before.OUTBOUND_ENABLED === undefined)
      delete process.env.OUTBOUND_ENABLED;
    if (before.PROVIDER_MODE === undefined) delete process.env.PROVIDER_MODE;
  });
});

describe("retries and failure isolation (metrics)", () => {
  const now = new Date("2026-11-05T18:00:00Z");

  it("a rerun after a failed send creates the missing jobs once and no duplicates", async () => {
    let failing = true;
    const q = fakeQueue({
      failFor: (p) => failing && p.tenantId === A && p.day === "2026-11-04",
    });
    await expect(runMetricsFanout({ now, send: q.send })).rejects.toThrow(
      "queue unavailable",
    );
    failing = false;
    const retry = await runMetricsFanout({ now, send: q.send });
    const keys = q.jobs().map((j) => j.singletonKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(4);
    expect(retry.queued).toBe(3); // A/11-05 was already queued before the failure
    expect(await runMetricsFanout({ now, send: q.send })).toEqual({
      queued: 0,
    });
  });

  it("DEFECT-1: one tenant send failure aborts the loop, so later tenants get no jobs that tick", async () => {
    const q = fakeQueue({ failFor: (p) => p.tenantId === A });
    await expect(runMetricsFanout({ now, send: q.send })).rejects.toThrow();
    // Current behaviour, recorded so a fix is a visible test change:
    expect(q.jobs().filter((j) => j.payload.tenantId === B)).toHaveLength(0);
    // No job was created under the failing tenant's identity either.
    expect(q.jobs().filter((j) => j.payload.tenantId === A)).toHaveLength(0);
  });
});

describe("runReportFanout", () => {
  it("queues only on the tenant-local report day and only for that tenant", async () => {
    // 2026-11-05 03:00Z: UTC tenant A is on the 5th; Los Angeles tenant B is still the 4th.
    const q = fakeQueue();
    const out = await runReportFanout({
      now: new Date("2026-11-05T03:00:00Z"),
      send: q.send,
    });
    expect(out).toEqual({ queued: 1 });
    expect(q.jobs()[0]).toMatchObject({
      queue: "report.monthly",
      payload: { tenantId: A, periodStart: "2026-10-01" },
      singletonKey: `report/${A}/2026-10-01`,
    });
    // 11-05 18:00Z: B is now on the 5th too (10:00 PST); A still queued once.
    const later = await runReportFanout({
      now: new Date("2026-11-05T18:00:00Z"),
      send: q.send,
    });
    expect(later).toEqual({ queued: 1 });
    expect(q.jobs().map((j) => j.payload.tenantId)).toEqual([A, B]);
  });

  it("running the same tick twice does not duplicate the job", async () => {
    const q = fakeQueue();
    const now = new Date("2026-11-05T18:00:00Z");
    await runReportFanout({ now, send: q.send });
    const again = await runReportFanout({ now, send: q.send });
    expect(again).toEqual({ queued: 0 });
    expect(q.jobs()).toHaveLength(2);
  });

  it("skips a tenant whose report is already sent, but not other tenants", async () => {
    state.reports[A] = [{ status: "sent" }];
    state.reports[B] = [{ status: "draft" }];
    const q = fakeQueue();
    await runReportFanout({
      now: new Date("2026-11-05T18:00:00Z"),
      send: q.send,
    });
    expect(q.jobs().map((j) => j.payload.tenantId)).toEqual([B]);
  });

  it("reads reports under each tenant's own context only", async () => {
    const q = fakeQueue();
    await runReportFanout({
      now: new Date("2026-11-05T18:00:00Z"),
      send: q.send,
    });
    expect(state.tenantCtxs).toEqual([
      { tenantId: A, role: "system" },
      { tenantId: B, role: "system" },
    ]);
  });

  it("wraps the year when the report day falls in January", async () => {
    state.tenantRows = [{ tenant_id: A, timezone: "UTC", report_day: 1 }];
    const q = fakeQueue();
    await runReportFanout({
      now: new Date("2027-01-01T10:00:00Z"),
      send: q.send,
    });
    expect(q.jobs()[0].payload).toEqual({
      tenantId: A,
      periodStart: "2026-12-01",
    });
  });

  it("DEFECT-2: a failing report read for one tenant aborts the whole fanout (no isolation)", async () => {
    state.failTenantReads.add(A);
    const q = fakeQueue();
    await expect(
      runReportFanout({ now: new Date("2026-11-05T18:00:00Z"), send: q.send }),
    ).rejects.toThrow("read failed");
    // B was due but never queued, and nothing leaked across tenants.
    expect(q.jobs()).toHaveLength(0);
    expect(state.tenantCtxs.every((c) => c.tenantId === A)).toBe(true);
  });

  it("ignores a report whose status is not sent and retries after a send failure", async () => {
    let failing = true;
    const q = fakeQueue({ failFor: () => failing });
    const now = new Date("2026-11-05T18:00:00Z");
    await expect(runReportFanout({ now, send: q.send })).rejects.toThrow();
    failing = false;
    expect(await runReportFanout({ now, send: q.send })).toEqual({ queued: 2 });
  });
});

describe("runWeeklyEmailFanout", () => {
  it("queues from Monday 08:00 local time and not before", async () => {
    const q = fakeQueue();
    // Mon 2026-11-02 07:59 UTC: A not yet; B (Sunday night in LA) not due.
    await runWeeklyEmailFanout({
      now: new Date("2026-11-02T07:59:00Z"),
      send: q.send,
    });
    expect(q.jobs()).toHaveLength(0);
    await runWeeklyEmailFanout({
      now: new Date("2026-11-02T08:00:00Z"),
      send: q.send,
    });
    expect(q.jobs().map((j) => j.payload)).toEqual([
      { tenantId: A, from: "2026-10-26", to: "2026-11-01" },
    ]);
    // 16:00Z is 08:00 PST Monday for B.
    await runWeeklyEmailFanout({
      now: new Date("2026-11-02T16:00:00Z"),
      send: q.send,
    });
    expect(q.jobs().map((j) => j.payload.tenantId)).toEqual([A, B]);
  });

  it("does not queue on other weekdays", async () => {
    const q = fakeQueue();
    await runWeeklyEmailFanout({
      now: new Date("2026-11-03T10:00:00Z"),
      send: q.send,
    });
    expect(q.send).not.toHaveBeenCalled();
  });

  it("hourly ticks all day Monday never duplicate a job", async () => {
    const q = fakeQueue();
    for (let hour = 0; hour < 24; hour += 1) {
      await runWeeklyEmailFanout({
        now: new Date(Date.UTC(2026, 10, 2, hour, 10)),
        send: q.send,
      });
    }
    const keys = q.jobs().map((j) => j.singletonKey);
    expect(keys).toEqual([`weekly/${A}/2026-10-26`, `weekly/${B}/2026-10-26`]);
  });

  it("is not gated by outbound flags (the handler is)", async () => {
    process.env.OUTBOUND_ENABLED = "false";
    const q = fakeQueue();
    await runWeeklyEmailFanout({
      now: new Date("2026-11-02T20:00:00Z"),
      send: q.send,
    });
    expect(q.jobs()).toHaveLength(2);
    delete process.env.OUTBOUND_ENABLED;
  });
});

describe("weekly email handler refuses to send when outbound flags are disabled", () => {
  const job = { tenantId: A, from: "2026-10-26", to: "2026-11-01" };
  const provider = {
    send: vi.fn(async () => {
      throw new Error("provider must not be called");
    }),
  };

  it.each([
    ["env off, tenant on", false, true],
    ["env on, tenant off", true, false],
    ["env off, tenant off", false, false],
  ])("%s sends nothing", async (_label, envEnabled, tenantEnabled) => {
    state.tenantSettings[A] = { weeklyEmailEnabled: tenantEnabled };
    // withTenant fake returns the first row of state.reports[A]; reuse it for the settings read.
    state.reports[A] = [
      { enabled: tenantEnabled } as unknown as { status: string },
    ];
    const out = await sendWeeklyClientEmail(job, {
      db: {} as never,
      provider: provider as never,
      envEnabled,
    });
    expect(out).toEqual({ sent: 0 });
    expect(provider.send).not.toHaveBeenCalled();
  });

  it("a missing tenant sends nothing", async () => {
    state.reports[A] = [];
    const out = await sendWeeklyClientEmail(job, {
      db: {} as never,
      provider: provider as never,
      envEnabled: true,
    });
    expect(out).toEqual({ sent: 0 });
  });
});

describe("worker and recurring registration", () => {
  it("registers four fanout workers, each running its fanout", async () => {
    await registerScheduleWorkers();
    expect(jobs.registered).toEqual([
      "metrics.fanout",
      "report.fanout",
      "usage.fanout",
      "client.weekly_fanout",
    ]);
  });

  it("schedules each fanout once with its cron and a stable key", async () => {
    await scheduleTenantJobs();
    expect(jobs.scheduled).toEqual([
      [
        "worker",
        "metrics.fanout",
        METRICS_FANOUT_CRON,
        {},
        "metrics-daily-fanout",
      ],
      [
        "worker",
        "report.fanout",
        REPORT_FANOUT_CRON,
        {},
        "report-monthly-fanout",
      ],
      ["worker", "usage.fanout", USAGE_FANOUT_CRON, {}, "usage-daily-fanout"],
      [
        "worker",
        "client.weekly_fanout",
        WEEKLY_EMAIL_FANOUT_CRON,
        {},
        "weekly-email-fanout",
      ],
    ]);
    const keys = jobs.scheduled.map((s) => s[4]);
    expect(new Set(keys).size).toBe(4);
  });
});
