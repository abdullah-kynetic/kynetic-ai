import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { stopJobs } from '@/server/jobs';
import { ingestMoneyWebhook, processMoneyEvent } from '@/server/billing/money-webhooks';
import { signStripePayload } from '@/server/billing/signature';
import {
  createBillingPlanDraft,
  decideBillingAction,
  runBillingDaily,
  startBilling
} from '@/server/billing/kynetic-billing';
import { createStubPlatformProvider } from '@/server/billing/platform-provider';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

// SPEC-3-02-A5: one month for one client, from start through a paid invoice, a failed renewal,
// grace, and a proposed suspension that only an admin decision turns into a suspension.

let db: TestDatabase;
let appDb!: ReturnType<typeof createDb>;
let workerDb!: ReturnType<typeof createDb>;
const BOOKS = IDS.tenantA;
const CLIENT = IDS.tenantB;
const SECRET = 'whsec_test_only';
const NOW = 1_800_000_000;
const DAY = 86_400_000;
const session = { userId: IDS.admin, via: 'session' as const };
const ENV = { PAYMENTS_ENABLED: true, PROVIDER_MODE: 'stub' as const };
let customer = '';
let subId = '';
let seq = 0;

const send = async (type: string, object: Record<string, unknown>) => {
  const raw = JSON.stringify({
    id: `evt_month_${++seq}`,
    type,
    created: NOW,
    livemode: false,
    data: { object }
  });
  const r = (await ingestMoneyWebhook({
    rawBody: raw,
    signatureHeader: signStripePayload(raw, SECRET, NOW),
    secrets: [SECRET],
    nowSec: NOW,
    db: appDb
  })) as { id: string };
  return processMoneyEvent(r.id, { db: workerDb, booksTenantId: BOOKS });
};
const subState = async () =>
  (await db.admin`select state from billing_subscriptions where id = ${subId}`)[0]!.state;
const suspendActions = async () =>
  db.admin`select id, status from billing_actions where kind = 'suspend' and payload->>'subscriptionId' = ${subId}`;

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
      name: 'Month plan',
      setupMinor: 1000,
      setupSchedule: [{ label: 'Setup', amountMinor: 1000, trigger: 'on_start' }],
      monthlyMinor: 2000,
      graceDays: 5
    },
    { db: appDb }
  );
  const r = await startBilling(
    session,
    plan.id,
    { tenantId: CLIENT, confirmAmounts: { setupMinor: 1000, monthlyMinor: 2000 } },
    { db: appDb, provider: createStubPlatformProvider(), env: ENV }
  );
  subId = r.subscriptionId;
  customer = (
    await db.admin`select stripe_customer_id from billing_subscriptions where id = ${subId}`
  )[0]!.stripe_customer_id as string;
});
afterAll(async () => {
  await stopJobs();
  await db?.drop();
});

describe('SPEC-3-02 one billing month', () => {
  it('SPEC-3-02-A5 a paid invoice posts to the ledger once; a failed renewal goes past_due, then grace, then a proposed suspension that never suspends by itself', async () => {
    const inv =
      await db.admin`select stripe_invoice_id from billing_invoices where subscription_id = ${subId}`;
    expect(inv).toHaveLength(1);
    const paid = {
      id: inv[0]!.stripe_invoice_id,
      customer,
      amount_due: 1000,
      amount_paid: 1000,
      status: 'paid'
    };
    await send('invoice.paid', paid);
    await send('invoice.paid', paid);
    const revenue =
      await db.admin`select coalesce(sum(e.amount_minor), 0)::int as n from ledger_entries e
      join ledger_transactions t on t.id = e.transaction_id
      where t.counterparty_tenant_id = ${CLIENT} and e.account = 'revenue'`;
    expect(revenue[0]!.n).toBe(1000);

    await send('invoice.payment_failed', {
      id: 'in_month_renewal',
      customer,
      amount_due: 2000,
      amount_paid: 0
    });
    expect(await subState()).toBe('past_due');

    const start = new Date(NOW * 1000);
    expect(await runBillingDaily({ db: workerDb, now: new Date(start.getTime() + DAY) })).toEqual({
      moved: 1,
      proposed: 0
    });
    expect(await subState()).toBe('grace');

    // Still inside the grace window: nothing moves.
    await runBillingDaily({ db: workerDb, now: new Date(start.getTime() + 3 * DAY) });
    expect(await subState()).toBe('grace');

    expect(
      await runBillingDaily({ db: workerDb, now: new Date(start.getTime() + 6 * DAY) })
    ).toEqual({
      moved: 1,
      proposed: 1
    });
    expect(await subState()).toBe('suspension_proposed');
    expect(await suspendActions()).toHaveLength(1);

    // Running again proposes nothing new and never suspends.
    await runBillingDaily({ db: workerDb, now: new Date(start.getTime() + 30 * DAY) });
    expect(await subState()).toBe('suspension_proposed');
    expect(await suspendActions()).toHaveLength(1);
  });

  it('SPEC-3-02-A5 only an admin decision suspends; a service key cannot decide and a decided action cannot be decided again', async () => {
    const [action] = await suspendActions();
    await expect(
      decideBillingAction(
        { userId: IDS.admin, via: 'service' },
        action!.id as string,
        { tenantId: CLIENT, decision: 'approve' },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await subState()).toBe('suspension_proposed');
    await decideBillingAction(
      session,
      action!.id as string,
      { tenantId: CLIENT, decision: 'approve' },
      { db: appDb }
    );
    expect(await subState()).toBe('suspended');
    expect((await suspendActions())[0]!.status).toBe('approved');
    await expect(
      decideBillingAction(
        session,
        action!.id as string,
        { tenantId: CLIENT, decision: 'reject' },
        { db: appDb }
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});
