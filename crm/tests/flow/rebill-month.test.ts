import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { ingestMoneyWebhook, processMoneyEvent } from '@/server/billing/money-webhooks';
import { signStripePayload } from '@/server/billing/signature';
import { createBillingPlanDraft, startBilling } from '@/server/billing/kynetic-billing';
import { createStubPlatformProvider } from '@/server/billing/platform-provider';
import {
  activateRebillRule,
  approveRebillRun,
  createRebillRule,
  getRebillRuns,
  runRebillClose
} from '@/server/billing/rebill';
import { IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

// SPEC-3-08-A6: one month of usage for one client, from the usage rows through the explained preview,
// the admin's approval, the stub Stripe invoice items, and the paid invoice posting to the ledger.

let db: TestDatabase;
let appDb!: ReturnType<typeof createDb>;
let workerDb!: ReturnType<typeof createDb>;
const BOOKS = IDS.tenantA;
const CLIENT = IDS.tenantB;
const SECRET = 'whsec_test_only';
const NOW = 1_800_000_000;
const session = { userId: IDS.admin, via: 'session' as const };
const provider = createStubPlatformProvider();
let customer = '';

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
  const r = await startBilling(
    session,
    plan.id,
    { tenantId: CLIENT, confirmAmounts: { setupMinor: 0, monthlyMinor: 1000 } },
    { db: appDb, provider, env: { PAYMENTS_ENABLED: true, PROVIDER_MODE: 'stub' } }
  );
  customer = (
    await db.admin`select stripe_customer_id from billing_subscriptions where id = ${r.subscriptionId}`
  )[0]!.stripe_customer_id as string;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-3-08 one rebilled month', () => {
  it('SPEC-3-08-A6 a month of usage gives explained lines, stub invoice items and ledger entries once paid', async () => {
    const rules = [
      {
        meter: 'voice_minutes',
        mode: 'included_then_overage',
        includedUnits: 100,
        unitPriceMicros: 50_000
      },
      { meter: 'sms', mode: 'pass_through' },
      { meter: 'llm', mode: 'markup_pct', markupBps: 1000 }
    ];
    for (const rule of rules) {
      const { rule: row, text } = await createRebillRule(
        session,
        { tenantId: CLIENT, effectiveFrom: '2026-11-01', ...rule },
        { db: appDb }
      );
      await activateRebillRule(
        session,
        row.id,
        { tenantId: CLIENT, confirmText: text },
        { db: appDb }
      );
    }
    // Thirty days: 4 minutes, 2 texts and 2,500 micros of AI each day.
    for (let d = 1; d <= 30; d++) {
      const day = `2026-11-${String(d).padStart(2, '0')}`;
      await db.admin`insert into usage_daily (tenant_id, day, call_count, call_seconds, call_cost_cents,
        sms_count, message_cost_cents, llm_cost_micros)
        values (${CLIENT}, ${day}, 1, 240, 4, 2, 2, 2500)`;
    }
    expect(await runRebillClose({ period: '2026-11' }, { db: workerDb, enabled: true })).toEqual({
      previews: 1,
      skippedFrozen: 0
    });
    const [run] = await getRebillRuns(
      session,
      { tenantId: CLIENT, period: '2026-11' },
      { db: appDb }
    );
    const byMeter = Object.fromEntries(run!.lines.map((l) => [l.meter, l]));
    // 120 minutes, 100 included, 20 over at 5 cents = 100 cents.
    expect(byMeter.voice_minutes).toMatchObject({ units: 120, billedMinor: 100 });
    // 60 texts passed through at cost: 60 cents.
    expect(byMeter.sms).toMatchObject({ units: 60, billedMinor: 60 });
    // 75,000 micros of AI plus 10 percent = 82,500 micros, rounded once to 8 cents.
    expect(byMeter.llm).toMatchObject({ billedMinor: 8 });
    expect(byMeter.voice_minutes!.explanation).toContain('120 minutes');
    expect(byMeter.voice_minutes!.explanation).toContain('billed $1.00');
    for (const l of run!.lines) expect(l.explanation).not.toMatch(/@|\+1/);
    expect(run!.totalMinor).toBe(168);

    const approved = await approveRebillRun(
      session,
      run!.id,
      { tenantId: CLIENT, confirmTotalMinor: 168 },
      { db: appDb, provider, env: { USAGE_REBILL_ENABLED: true, PROVIDER_MODE: 'stub' } }
    );
    expect(approved.itemIds).toHaveLength(3);
    const items = provider.calls.filter((c) => c.method === 'createInvoiceItem');
    expect(items.map((c) => c.idempotencyKey.startsWith(`rebill-${run!.id}-`))).toEqual([
      true,
      true,
      true
    ]);
    expect((await db.admin`select status from rebill_runs where id = ${run!.id}`)[0]!.status).toBe(
      'invoiced'
    );

    // Stripe puts the pending items on the next subscription invoice; when it is paid, the ledger posts it.
    const raw = JSON.stringify({
      id: 'evt_rebill_paid',
      type: 'invoice.paid',
      created: NOW,
      livemode: false,
      data: {
        object: {
          id: 'in_rebill_dec',
          customer,
          amount_due: 1168,
          amount_paid: 1168,
          status: 'paid'
        }
      }
    });
    const r = (await ingestMoneyWebhook({
      rawBody: raw,
      signatureHeader: signStripePayload(raw, SECRET, NOW),
      secrets: [SECRET],
      nowSec: NOW,
      db: appDb
    })) as { id: string };
    await processMoneyEvent(r.id, { db: workerDb, booksTenantId: BOOKS });
    const revenue = await db.admin`select coalesce(sum(e.amount_minor), 0)::int as n
      from ledger_entries e join ledger_transactions t on t.id = e.transaction_id
      where t.counterparty_tenant_id = ${CLIENT} and e.account = 'revenue'`;
    expect(revenue[0]!.n).toBe(1168);
  });
});
