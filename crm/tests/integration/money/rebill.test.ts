import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { createBillingPlanDraft, startBilling } from '@/server/billing/kynetic-billing';
import { createStubPlatformProvider } from '@/server/billing/platform-provider';
import {
  activateRebillRule,
  approveRebillRun,
  createRebillRule,
  getRebillRuns,
  runRebillClose
} from '@/server/billing/rebill';
import { withTenant } from '@/server/tenancy';
import { sql } from 'drizzle-orm';
import { ctx, IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

// SPEC-3-08 usage rebilling: rules, the month close and approval. Stub provider only; nothing reaches
// Stripe. Tenant B is the client; tenant A has no rule.

let db: TestDatabase;
let appDb!: ReturnType<typeof createDb>;
let workerDb!: ReturnType<typeof createDb>;
const CLIENT = IDS.tenantB;
const session = { userId: IDS.admin, via: 'session' as const };
const service = { userId: IDS.admin, via: 'service' as const };
const ENV = { USAGE_REBILL_ENABLED: true, PROVIDER_MODE: 'stub' as const };
const provider = createStubPlatformProvider();

const close = (period: string) => runRebillClose({ period }, { db: workerDb, enabled: true });
const runOf = async (period: string) =>
  (
    await db.admin`select * from rebill_runs where tenant_id = ${CLIENT} and period = ${period}`
  )[0]!;
const linesOf = async (runId: string) =>
  db.admin`select kind, meter, adjusts_period, units::int, cost_micros::int, billed_minor::int, explanation
    from rebill_lines where run_id = ${runId} order by kind, meter`;
const usage = (day: string, seconds: number, costCents: number, unknown = false) =>
  db.admin`insert into usage_daily (tenant_id, day, call_count, call_seconds, call_cost_cents, cost_unknown)
    values (${CLIENT}, ${day}, 1, ${seconds}, ${costCents}, ${unknown})
    on conflict (tenant_id, day) do update set call_seconds = excluded.call_seconds,
      call_cost_cents = excluded.call_cost_cents, cost_unknown = excluded.cost_unknown`;

beforeAll(async () => {
  db = await createTestDatabase({ jobs: true });
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  workerDb = createDb(db.worker);
  process.env.APP_BASE_URL = 'http://localhost:3000';
  process.env.DATABASE_URL = db.urls.app;
  process.env.DATABASE_URL_WORKER = db.urls.worker;
  process.env.DATABASE_URL_AUTH = db.authUrl;
  process.env.BETTER_AUTH_SECRET = 'x'.repeat(32);
  process.env.APP_ENCRYPTION_KEY = 'y'.repeat(32);
  // The client has a Stripe customer through Kynetic billing (stub).
  const { plan } = await createBillingPlanDraft(
    session,
    {
      tenantId: CLIENT,
      name: 'Plan',
      setupMinor: 0,
      setupSchedule: [],
      monthlyMinor: 1000,
      graceDays: 5
    },
    { db: appDb }
  );
  await startBilling(
    session,
    plan.id,
    { tenantId: CLIENT, confirmAmounts: { setupMinor: 0, monthlyMinor: 1000 } },
    { db: appDb, provider, env: { PAYMENTS_ENABLED: true, PROVIDER_MODE: 'stub' } }
  );
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-3-08 usage rebilling', () => {
  it('SPEC-3-08-A2 no rules means no runs, and no rule rows are seeded', async () => {
    // The shared fixture adds one inactive rule and one skipped run dated 2000; nothing else exists.
    expect(
      (
        await db.admin`select count(*)::int as n from rebill_rules where active or effective_from > '2000-12-31'`
      )[0]!.n
    ).toBe(0);
    await usage('2026-09-03', 600, 120);
    expect(await close('2026-09')).toEqual({ previews: 0, skippedFrozen: 0 });
    expect(
      (await db.admin`select count(*)::int as n from rebill_runs where period <> '2000-01'`)[0]!.n
    ).toBe(0);
    // The flag off does nothing at all.
    expect(await runRebillClose({ period: '2026-09' }, { db: workerDb, enabled: false })).toEqual({
      previews: 0,
      skippedFrozen: 0
    });
  });

  it('SPEC-3-08-A9 an SMS per-unit rule is refused while usage has no SMS segments', async () => {
    await expect(
      createRebillRule(
        session,
        {
          tenantId: CLIENT,
          meter: 'sms',
          mode: 'per_unit',
          unitPriceMicros: 15_000,
          effectiveFrom: '2026-01-01'
        },
        { db: appDb }
      )
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fieldErrors: { mode: ['sms_segments_missing'] }
    });
    const ok = await createRebillRule(
      session,
      { tenantId: CLIENT, meter: 'sms', mode: 'pass_through', effectiveFrom: '2026-01-01' },
      { db: appDb }
    );
    expect(ok.rule.active).toBe(false);
  });

  it('SPEC-3-08-A5 activating and approving need the admin session, the typed rule and the exact total; a service token is refused', async () => {
    const { rule, text } = await createRebillRule(
      service,
      {
        tenantId: CLIENT,
        meter: 'voice_minutes',
        mode: 'markup_pct',
        markupBps: 2000,
        effectiveFrom: '2026-01-01'
      },
      { db: appDb }
    );
    expect(rule.active).toBe(false);
    await expect(
      activateRebillRule(service, rule.id, { tenantId: CLIENT, confirmText: text }, { db: appDb })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      activateRebillRule(session, rule.id, { tenantId: CLIENT, confirmText: 'yes' }, { db: appDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const on = await activateRebillRule(
      session,
      rule.id,
      { tenantId: CLIENT, confirmText: text },
      { db: appDb }
    );
    expect(on.rule.active).toBe(true);

    // A second active voice rule for overlapping dates is refused.
    const dup = await createRebillRule(
      session,
      {
        tenantId: CLIENT,
        meter: 'voice_minutes',
        mode: 'pass_through',
        effectiveFrom: '2026-06-01'
      },
      { db: appDb }
    );
    await expect(
      activateRebillRule(
        session,
        dup.rule.id,
        { tenantId: CLIENT, confirmText: dup.text },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });

    // November: 10 minutes at 100 cents cost, plus 20 percent.
    await usage('2026-11-04', 600, 100);
    await close('2026-11');
    const run = await runOf('2026-11');
    expect(Number(run.total_minor)).toBe(120);
    await expect(
      approveRebillRun(
        service,
        run.id,
        { tenantId: CLIENT, confirmTotalMinor: 120 },
        { db: appDb, provider, env: ENV }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      approveRebillRun(
        session,
        run.id,
        { tenantId: CLIENT, confirmTotalMinor: 119 },
        { db: appDb, provider, env: ENV }
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const r = await approveRebillRun(
      session,
      run.id,
      { tenantId: CLIENT, confirmTotalMinor: 120 },
      { db: appDb, provider, env: ENV }
    );
    expect(r.status).toBe('invoiced');
    expect(r.itemIds).toHaveLength(1);
    // Approving again changes nothing and makes no second item.
    await expect(
      approveRebillRun(
        session,
        run.id,
        { tenantId: CLIENT, confirmTotalMinor: 120 },
        { db: appDb, provider, env: ENV }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(provider.calls.filter((c) => c.method === 'createInvoiceItem')).toHaveLength(1);
  });

  it('SPEC-3-08-A4 running the close twice leaves one run per client and month', async () => {
    await usage('2026-10-02', 120, 20);
    await close('2026-10');
    await close('2026-10');
    const n = await db.admin`select count(*)::int as n from rebill_runs where period = '2026-10'`;
    expect(n[0]!.n).toBe(1);
    // Tenant A has no rule, so it has no run.
    expect(
      (
        await db.admin`select count(*)::int as n from rebill_runs where tenant_id = ${IDS.tenantA} and period = '2026-10'`
      )[0]!.n
    ).toBe(0);
  });

  it('SPEC-3-08-A3 unknown-cost days block approval until acknowledged, and are never billed', async () => {
    await usage('2026-08-05', 600, 100);
    await usage('2026-08-06', 6000, 0, true);
    await close('2026-08');
    const run = await runOf('2026-08');
    expect(run.has_unknown_cost).toBe(true);
    expect(
      run.unknown_cost_days.map((d: Date | string) =>
        String(d instanceof Date ? d.toISOString().slice(0, 10) : d)
      )
    ).toEqual(['2026-08-06']);
    // Only the known day: 10 minutes, cost 100 cents, plus 20 percent.
    expect(Number(run.total_minor)).toBe(120);
    expect((await linesOf(run.id))[0]).toMatchObject({ meter: 'voice_minutes', units: 10 });
    await expect(
      approveRebillRun(
        session,
        run.id,
        { tenantId: CLIENT, confirmTotalMinor: 120 },
        { db: appDb, provider, env: ENV }
      )
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      fieldErrors: { acknowledgeUnknown: ['unknown_cost_days'] }
    });
    const r = await approveRebillRun(
      session,
      run.id,
      { tenantId: CLIENT, confirmTotalMinor: 120, acknowledgeUnknown: true },
      { db: appDb, provider, env: ENV }
    );
    expect(r.status).toBe('invoiced');
  });

  it('SPEC-3-08-A8 an approved month is frozen and later usage becomes an adjustment on a later month', async () => {
    const nov = await runOf('2026-11');
    await expect(
      db.admin`update rebill_lines set billed_minor = 1 where run_id = ${nov.id}`
    ).rejects.toThrow(/frozen/);
    await expect(
      db.admin`update rebill_runs set total_minor = 1 where id = ${nov.id}`
    ).rejects.toThrow(/frozen/);
    await expect(db.admin`delete from rebill_runs where id = ${nov.id}`).rejects.toThrow(/frozen/);
    // A late usage row for November: another 10 minutes at 100 cents.
    await usage('2026-11-20', 600, 100);
    await close('2026-11');
    expect(Number((await runOf('2026-11')).total_minor)).toBe(120);
    await usage('2026-12-01', 60, 10);
    await close('2026-12');
    const dec = await runOf('2026-12');
    const adj = (await linesOf(dec.id)).filter((l) => l.kind === 'adjustment');
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ adjusts_period: '2026-11', billed_minor: 120 });
    // Recalculating December does not add the correction twice.
    await close('2026-12');
    expect((await linesOf(dec.id)).filter((l) => l.kind === 'adjustment')).toHaveLength(1);
  });

  it('SPEC-3-08-A7 a client cannot read or write rules, runs or lines', async () => {
    const seen = await withTenant(
      ctx.ownerB(),
      async (tx) => {
        const r = await tx.execute<{ n: number }>(sql`select
          (select count(*) from rebill_rules)::int + (select count(*) from rebill_runs)::int
          + (select count(*) from rebill_lines)::int as n`);
        return r[0]!.n;
      },
      { db: appDb }
    );
    expect(seen).toBe(0);
    await expect(
      withTenant(
        ctx.ownerB(),
        (tx) =>
          tx.execute(sql`insert into rebill_rules (tenant_id, meter, mode, effective_from)
            values (${CLIENT}, 'email', 'pass_through', '2026-01-01')`),
        { db: appDb }
      )
    ).rejects.toThrow();
    // An admin reading through the service API sees them.
    const runs = await getRebillRuns(service, { tenantId: CLIENT }, { db: appDb });
    expect(runs.length).toBeGreaterThan(0);
  });
});
