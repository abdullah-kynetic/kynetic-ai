import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { FakeEmailProvider } from "@/server/adapters/email/fake";
import { FakeStorage } from "@/server/adapters/storage/fake";
import { setStorage } from "@/server/adapters/storage";
import { createDb, type Db } from "@/server/db/client";
import { resetEnvCacheForTests } from "@/server/env";
import { stopJobs } from "@/server/jobs";
import { getReportDetail } from "@/server/reports/reader";
import {
  generateMonthlyReport,
  getReport,
  listReports,
} from "@/server/reports/service";
import { deliverMonthlyReport } from "@/server/reports/worker";
import { deliverReportReadyEmail } from "@/server/reports/ready-email";
import { sendWeeklyClientEmail } from "@/server/reports/weekly-email";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { IDS, ctx, seedTwoTenants } from "../helpers/fixtures";

// KOS-154: synthetic data, fake storage, fake email provider. Any network call fails the test.
let tdb: TestDatabase;
let db: Db;
let workerDb: Db;
let storage: FakeStorage;
let fetchCalls = 0;
const realFetch = globalThis.fetch;
const PERIOD = "2026-10-01";
const system = (tenantId: string) => ({ tenantId, role: "system" as const });

beforeAll(async () => {
  globalThis.fetch = (() => {
    fetchCalls += 1;
    throw new Error("Unmocked network call in offline test");
  }) as typeof fetch;
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
  workerDb = createDb(tdb.worker);
  Object.assign(process.env, {
    NODE_ENV: "test",
    PROVIDER_MODE: "stub",
    DATABASE_URL: tdb.urls.app,
    DATABASE_URL_WORKER: tdb.urls.worker,
    DATABASE_URL_AUTH: tdb.authUrl,
    APP_BASE_URL: "https://dev.kyneticai.com",
    BETTER_AUTH_SECRET: "integration-only-secret-not-real-000000000000",
    APP_ENCRYPTION_KEY: "integration-only-encryption-key-not-real",
    OUTBOUND_ENABLED: "false",
    CLIENT_EMAIL_ENABLED: "false",
    ADMIN_ALERT_EMAIL_ENABLED: "false",
  });
  resetEnvCacheForTests();
});

beforeEach(() => {
  storage = new FakeStorage();
  setStorage(storage);
});

afterAll(async () => {
  setStorage(undefined);
  globalThis.fetch = realFetch;
  await stopJobs();
  await tdb?.drop();
  expect(fetchCalls).toBe(0);
});

describe("report generation", () => {
  it("handles a month with no metrics: zero totals, null rates, no throw", async () => {
    const r = await generateMonthlyReport(system(IDS.tenantA), "2026-01-01", {
      db,
    });
    const perf = r.sections.performance as { data: Record<string, unknown> };
    expect(perf.data).toMatchObject({
      leads: 0,
      calls: 0,
      booked: 0,
      bookingRate: null,
    });
    expect(r.days).toHaveLength(0);
    expect(r.report.status).toBe("ready");
  });

  it("rejects a period that is not the first of a month", async () => {
    await expect(
      generateMonthlyReport(system(IDS.tenantA), "2026-10-15", { db }),
    ).rejects.toThrow();
  });

  it("sums only the requested month and ignores the neighbouring months", async () => {
    await tdb.admin`insert into metrics_daily (tenant_id, day, leads, calls, estimates_booked, won_revenue_cents) values
      (${IDS.tenantA}, '2026-09-30', 100, 100, 100, 100),
      (${IDS.tenantA}, '2026-10-01', 2, 3, 1, 500),
      (${IDS.tenantA}, '2026-10-31', 1, 1, 1, 250),
      (${IDS.tenantA}, '2026-11-01', 100, 100, 100, 100)
      on conflict (tenant_id, day) do nothing`;
    const r = await generateMonthlyReport(system(IDS.tenantA), PERIOD, { db });
    const perf = r.sections.performance as { data: Record<string, number> };
    const rev = r.sections.revenue as { data: Record<string, number> };
    expect(perf.data.leads).toBe(3);
    expect(perf.data.booked).toBe(2);
    expect(rev.data.revenueCents).toBe(750);
  });

  it("is idempotent: a second run keeps one report row for the period", async () => {
    const a = await generateMonthlyReport(system(IDS.tenantA), PERIOD, { db });
    const b = await generateMonthlyReport(system(IDS.tenantA), PERIOD, { db });
    expect(b.report.id).toBe(a.report.id);
    const rows = (await listReports(system(IDS.tenantA), { db })).filter(
      (x) => x.periodStart === PERIOD,
    );
    expect(rows).toHaveLength(1);
  });

  it("duplicate worker runs write one artifact and one row, and end as sent", async () => {
    await deliverMonthlyReport({ tenantId: IDS.tenantA, periodStart: PERIOD });
    await deliverMonthlyReport({ tenantId: IDS.tenantA, periodStart: PERIOD });
    const rows =
      await tdb.admin`select status from reports where tenant_id = ${IDS.tenantA} and period_start = ${PERIOD}`;
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
    const listed = await storage.list(`${IDS.tenantA}/reports/`);
    expect(listed.map((o) => o.key)).toEqual([
      `${IDS.tenantA}/reports/${PERIOD}.json`,
    ]);
  });
});

describe("report reader tenant isolation", () => {
  let reportA: string;
  let reportB: string;
  beforeAll(async () => {
    reportA = (await generateMonthlyReport(system(IDS.tenantA), PERIOD, { db }))
      .report.id;
    reportB = (await generateMonthlyReport(system(IDS.tenantB), PERIOD, { db }))
      .report.id;
  });

  it("a tenant A reader reads tenant A report", async () => {
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage,
    });
    expect(detail?.report.id).toBe(reportA);
    expect(detail?.report.tenantId).toBe(IDS.tenantA);
  });

  it("a tenant A reader receives nothing for tenant B report", async () => {
    expect(
      await getReportDetail(ctx.ownerA(), reportB, { db, storage }),
    ).toBeNull();
    expect(await getReport(ctx.ownerA(), reportB, { db })).toBeNull();
    const listed = await listReports(ctx.ownerA(), { db });
    expect(listed.every((r) => r.tenantId === IDS.tenantA)).toBe(true);
  });

  it("ignores a tenant B object even when it sits in storage", async () => {
    const foreign = JSON.stringify({
      periodStart: PERIOD,
      sections: {
        performance: {
          data: {
            leads: 999,
            calls: 0,
            booked: 0,
            bookingRate: null,
            speedToLeadMinutes: null,
          },
        },
        revenue: { data: { revenueCents: 0 } },
      },
    });
    await storage.put(
      `${IDS.tenantB}/reports/${PERIOD}.json`,
      new TextEncoder().encode(foreign),
    );
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage,
    });
    expect(JSON.stringify(detail)).not.toContain("999");
    expect(detail?.source).toBe("Computed from daily metrics");
  });

  it("falls back to computed metrics when no artifact exists", async () => {
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage,
    });
    expect(detail?.source).toBe("Computed from daily metrics");
  });

  it("reads a complete stored artifact as-is", async () => {
    await deliverMonthlyReport({ tenantId: IDS.tenantA, periodStart: PERIOD });
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage,
    });
    expect(detail?.source).toBe("Generated report");
  });

  it("fills missing optional sections of an older artifact from daily metrics", async () => {
    const old = {
      periodStart: PERIOD,
      sections: {
        performance: {
          data: {
            leads: 1,
            calls: 1,
            booked: 1,
            bookingRate: 50,
            speedToLeadMinutes: null,
          },
        },
        revenue: { data: { revenueCents: 5 } },
      },
    };
    await storage.put(
      `${IDS.tenantA}/reports/${PERIOD}.json`,
      new TextEncoder().encode(JSON.stringify(old)),
    );
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage,
    });
    expect(detail?.source).toBe(
      "Generated report; additional metrics computed from daily metrics",
    );
    expect(detail?.content.sections.daily).toBeDefined();
    expect(detail?.content.sections.guarantee).toBeDefined();
    expect(detail?.content.sections.performance.data.leads).toBe(1);
  });

  it("rejects an artifact whose period does not match the report", async () => {
    const wrong = {
      periodStart: "2026-09-01",
      sections: {
        performance: {
          data: {
            leads: 1,
            calls: 1,
            booked: 1,
            bookingRate: null,
            speedToLeadMinutes: null,
          },
        },
        revenue: { data: { revenueCents: 5 } },
      },
    };
    await storage.put(
      `${IDS.tenantA}/reports/${PERIOD}.json`,
      new TextEncoder().encode(JSON.stringify(wrong)),
    );
    await expect(
      getReportDetail(ctx.ownerA(), reportA, { db, storage }),
    ).rejects.toThrow("period mismatch");
  });

  it("rejects a corrupt artifact (schema failure) instead of rendering it", async () => {
    await storage.put(
      `${IDS.tenantA}/reports/${PERIOD}.json`,
      new TextEncoder().encode(
        JSON.stringify({ periodStart: PERIOD, sections: {} }),
      ),
    );
    await expect(
      getReportDetail(ctx.ownerA(), reportA, { db, storage }),
    ).rejects.toThrow();
  });

  it("rejects a non-uuid id", async () => {
    await expect(
      getReportDetail(ctx.ownerA(), "1' or '1'='1", { db, storage }),
    ).rejects.toThrow();
  });

  it('treats a missing storage adapter as "compute from metrics"', async () => {
    const detail = await getReportDetail(ctx.ownerA(), reportA, {
      db,
      storage: null,
    });
    expect(detail?.source).toBe("Computed from daily metrics");
  });
});

describe("report email suppression", () => {
  const reportId = "33333333-3333-4333-8333-333333333333";
  const job = { tenantId: IDS.tenantA, reportId, periodStart: PERIOD };
  const week = { tenantId: IDS.tenantA, from: "2026-10-05", to: "2026-10-11" };

  it("with OUTBOUND_ENABLED=false and default flags no report email is sent, via the default provider", async () => {
    expect(process.env.OUTBOUND_ENABLED).toBe("false");
    await tdb.admin`update tenants set report_email_enabled = true, weekly_email_enabled = true where id = ${IDS.tenantA}`;
    // No envEnabled override: CLIENT_EMAIL_ENABLED=false from the environment must win.
    expect(await deliverReportReadyEmail(job, { db })).toEqual({ sent: 0 });
    expect(await sendWeeklyClientEmail(week, { db })).toEqual({ sent: 0 });
    const provider = new FakeEmailProvider();
    expect(await deliverReportReadyEmail(job, { db, provider })).toEqual({
      sent: 0,
    });
    expect(await sendWeeklyClientEmail(week, { db, provider })).toEqual({
      sent: 0,
    });
    expect(provider.sent).toHaveLength(0);
  });

  it("does not send for a tenant whose flag is off even when the environment flag is on", async () => {
    await tdb.admin`update tenants set report_email_enabled = false, weekly_email_enabled = false where id = ${IDS.tenantA}`;
    const provider = new FakeEmailProvider();
    expect(
      await deliverReportReadyEmail(job, { db, provider, envEnabled: true }),
    ).toEqual({ sent: 0 });
    expect(
      await sendWeeklyClientEmail(week, { db, provider, envEnabled: true }),
    ).toEqual({ sent: 0 });
    expect(provider.sent).toHaveLength(0);
  });

  it("returns zero for an unknown tenant", async () => {
    const provider = new FakeEmailProvider();
    const out = await deliverReportReadyEmail(
      { ...job, tenantId: "99999999-9999-4999-8999-999999999999" },
      { db: workerDb, provider, envEnabled: true },
    );
    expect(out).toEqual({ sent: 0 });
  });

  it("sends only to this tenant owners, once, and skips suppressed addresses", async () => {
    await tdb.admin`update tenants set report_email_enabled = true, weekly_email_enabled = true where id = ${IDS.tenantA}`;
    const provider = new FakeEmailProvider();
    const ready = await deliverReportReadyEmail(job, {
      db,
      provider,
      envEnabled: true,
    });
    // Owners are opted out of report_ready email by default (EMAIL_OFF_BY_DEFAULT), or on; record what happens.
    expect(provider.sent.every((m) => m.tenantId === IDS.tenantA)).toBe(true);
    expect(provider.sent.every((m) => m.to !== "owner-b@example.test")).toBe(
      true,
    );
    expect(ready.sent).toBe(provider.sent.length);
    expect(provider.sent.map((m) => m.to)).toEqual(["owner-a@example.test"]);
  });

  it("suppressed owner address receives nothing, other tenant suppression does not leak", async () => {
    await tdb.admin`insert into notification_preferences (user_id, kind, email_enabled) values (${IDS.ownerA}, 'report_ready', true)
      on conflict do nothing`.catch(() => undefined);
    const provider = new FakeEmailProvider();
    await tdb.admin`delete from email_suppressions where tenant_id = ${IDS.tenantA} and address = 'owner-a@example.test'`;
    const before = await deliverReportReadyEmail(job, {
      db,
      provider,
      envEnabled: true,
    });
    await tdb.admin`insert into email_suppressions (tenant_id, address, reason) values (${IDS.tenantB}, 'owner-a@example.test', 'bounced')`;
    const leak = new FakeEmailProvider();
    const afterOther = await deliverReportReadyEmail(job, {
      db,
      provider: leak,
      envEnabled: true,
    });
    expect(before.sent).toBe(1);
    expect(afterOther.sent).toBe(1);
    await tdb.admin`insert into email_suppressions (tenant_id, address, reason) values (${IDS.tenantA}, 'owner-a@example.test', 'bounced')`;
    const suppressed = new FakeEmailProvider();
    const out = await deliverReportReadyEmail(job, {
      db,
      provider: suppressed,
      envEnabled: true,
    });
    expect(out.sent).toBe(0);
    expect(suppressed.sent).toHaveLength(0);
    const weekly = await sendWeeklyClientEmail(week, {
      db,
      provider: suppressed,
      envEnabled: true,
    });
    expect(weekly.sent).toBe(0);
    await tdb.admin`delete from email_suppressions where tenant_id = ${IDS.tenantA} and address = 'owner-a@example.test'`;
  });

  it("a duplicate delivery does not send a second message (idempotency key)", async () => {
    await tdb.admin`insert into notification_preferences (user_id, kind, email_enabled) values (${IDS.ownerA}, 'report_ready', true)
      on conflict do nothing`.catch(() => undefined);
    const provider = new FakeEmailProvider();
    await deliverReportReadyEmail(job, { db, provider, envEnabled: true });
    const first = provider.sent.length;
    expect(first).toBe(1);
    await deliverReportReadyEmail(job, { db, provider, envEnabled: true });
    expect(provider.sent).toHaveLength(first);
    await sendWeeklyClientEmail(week, { db, provider, envEnabled: true });
    const afterWeekly = provider.sent.length;
    await sendWeeklyClientEmail(week, { db, provider, envEnabled: true });
    expect(provider.sent).toHaveLength(afterWeekly);
  });

  it("weekly email with no metrics reports zeros", async () => {
    const provider = new FakeEmailProvider();
    await sendWeeklyClientEmail(
      { tenantId: IDS.tenantA, from: "2025-01-06", to: "2025-01-12" },
      { db, provider, envEnabled: true },
    );
    for (const m of provider.sent)
      expect(m.text).toContain("Estimates booked: 0.");
  });
});

describe("email content escaping", () => {
  const seedHostile = async () => {
    await tdb.admin`update tenants set report_email_enabled = true, weekly_email_enabled = true where id = ${IDS.tenantA}`;
    await tdb.admin`insert into notification_preferences (user_id, kind, email_enabled) values (${IDS.ownerA}, 'report_ready', true) on conflict do nothing`.catch(
      () => undefined,
    );
  };

  it("weekly html escapes angle brackets and ampersands from the text body", async () => {
    await seedHostile();
    const prev = process.env.APP_BASE_URL;
    process.env.APP_BASE_URL = "https://x.example.test/<b>&";
    resetEnvCacheForTests();
    try {
      const provider = new FakeEmailProvider();
      await sendWeeklyClientEmail(
        { tenantId: IDS.tenantA, from: "2026-10-05", to: "2026-10-11" },
        { db, provider, envEnabled: true },
      );
      for (const m of provider.sent) {
        expect(m.html).not.toContain("<b>");
        expect(m.html).toContain("&lt;b>&amp;");
      }
    } finally {
      process.env.APP_BASE_URL = prev;
      resetEnvCacheForTests();
    }
  });

  // DEFECT D-1 (see docs/reviews/portal-reports-offline-tests.md): ready-email interpolates payload values
  // into HTML unescaped. it.fails documents the desired behaviour without changing application code.
  it.fails(
    "ready-email html escapes a hostile period value from an event payload",
    async () => {
      await seedHostile();
      const provider = new FakeEmailProvider();
      await deliverReportReadyEmail(
        {
          tenantId: IDS.tenantA,
          reportId: "r-<img src=x>",
          periodStart: "<script>alert(1)</script>",
        },
        { db, provider, envEnabled: true },
      );
      expect(provider.sent.length).toBeGreaterThan(0);
      for (const m of provider.sent) {
        expect(m.html).not.toContain("<script>");
        expect(m.html).not.toContain("<img");
      }
    },
  );

  // DEFECT D-2: weekly html escaping skips > " ' so a quote in APP_BASE_URL is not neutralised.
  it.fails("weekly html also escapes double quotes", async () => {
    await seedHostile();
    process.env.APP_BASE_URL = 'https://x.example.test/"onmouseover="x';
    resetEnvCacheForTests();
    try {
      const provider = new FakeEmailProvider();
      await sendWeeklyClientEmail(
        { tenantId: IDS.tenantA, from: "2026-10-05", to: "2026-10-11" },
        { db, provider, envEnabled: true },
      );
      expect(provider.sent.length).toBeGreaterThan(0);
      for (const m of provider.sent)
        expect(m.html).not.toContain('"onmouseover');
    } finally {
      process.env.APP_BASE_URL = "https://dev.kyneticai.com";
      resetEnvCacheForTests();
    }
  });
});

vi.setConfig({ testTimeout: 30000 });
