import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import {
  createBillingPlanDraft,
  startBilling,
  type StartDeps
} from '@/server/billing/kynetic-billing';
import { createStubPlatformProvider } from '@/server/billing/platform-provider';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const CLIENT = IDS.tenantB;
const OTHER = IDS.tenantA;
const DEAL = 'dddddddd-0000-4000-8000-0000000000d1';
const session = { userId: IDS.admin, via: 'session' as const };
const service = { userId: IDS.admin, via: 'service' as const };
const ENV = { PAYMENTS_ENABLED: true, PROVIDER_MODE: 'stub' as const };
const draft = (over: Record<string, unknown> = {}) => ({
  tenantId: CLIENT,
  name: 'Test plan',
  setupMinor: 3000,
  setupSchedule: [
    { label: 'Deposit', amountMinor: 1000, trigger: 'on_start' },
    { label: 'Balance', amountMinor: 1500, trigger: 'on_start' },
    { label: 'Go-live', amountMinor: 500, trigger: 'on_go_live' }
  ],
  monthlyMinor: 2000,
  graceDays: 5,
  ...over
});
const newPlan = async (over: Record<string, unknown> = {}) =>
  (await createBillingPlanDraft(session, draft(over), { db: appDb })).plan;
const confirm = { tenantId: CLIENT, confirmAmounts: { setupMinor: 3000, monthlyMinor: 2000 } };
const count = async (q: string) => Number((await db.admin.unsafe(q))[0]!.n);

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
  const [plan] =
    await db.admin`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days)
    values (${CLIENT}, 'p', 0, 0, 1) returning id`;
  await db.admin`insert into billing_subscriptions (tenant_id, plan_id, state) values (${CLIENT}, ${plan!.id}, 'pending')`;
  await db.admin`insert into billing_invoices (tenant_id, stripe_invoice_id, kind, amount_due_minor, status) values (${CLIENT}, 'in_t', 'setup', 0, 'open')`;
  await db.admin`insert into billing_actions (tenant_id, kind, proposed_by) values (${CLIENT}, 'start', 'system')`;
});
afterAll(async () => {
  await db?.drop();
});

describe('SPEC-3-02 Kynetic billing tables', () => {
  it('SPEC-3-02-A1 no default amounts: migrations seed no plan rows and the amount columns have no default', async () => {
    const dir = join(__dirname, '../../../drizzle');
    const sql = readdirSync(dir)
      .filter((f) => f.startsWith('1163_'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    expect(sql).not.toMatch(/INSERT INTO billing_/i);
    const defaults =
      await db.admin`select column_name, column_default from information_schema.columns
      where table_name = 'billing_plans' and column_name in ('setup_minor','monthly_minor','grace_days')`;
    expect(defaults.every((c) => c.column_default === null)).toBe(true);
    const fresh = await createTestDatabase();
    try {
      expect((await fresh.admin`select count(*)::int as n from billing_plans`)[0]!.n).toBe(0);
    } finally {
      await fresh.drop();
    }
  });

  it('SPEC-3-02-A7 owner, staff and VA roles get zero rows or an error on every billing table; admin reads them', async () => {
    for (const table of [
      'billing_plans',
      'billing_subscriptions',
      'billing_invoices',
      'billing_actions'
    ]) {
      for (const role of ['owner', 'staff', 'va']) {
        const rows = await db.app.begin(async (t) => {
          await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.role', ${role}, true)`;
          return t.unsafe(`select 1 from ${table}`);
        });
        expect(rows.length, `${role} on ${table}`).toBe(0);
      }
      const admin = await db.app.begin(async (t) => {
        await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.user_id', ${IDS.admin}, true), set_config('app.role', 'admin', true)`;
        return t.unsafe(`select 1 from ${table}`);
      });
      expect(admin.length, `admin on ${table}`).toBeGreaterThan(0);
    }
  });

  it('SPEC-3-02-A7 a client role cannot write a billing plan', async () => {
    await expect(
      db.app.begin(async (t) => {
        await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.role', 'owner', true)`;
        await t`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days) values (${CLIENT}, 'x', 1, 1, 1)`;
      })
    ).rejects.toThrow();
  });

  it('SPEC-3-02-A1 a draft whose schedule does not add up to the setup amount is refused', async () => {
    await expect(
      createBillingPlanDraft(session, draft({ setupMinor: 9999 }), { db: appDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      createBillingPlanDraft(session, draft({ monthlyMinor: undefined }), { db: appDb })
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('SPEC-3-02 starting billing (Stripe test mode, stub provider)', () => {
  it('SPEC-3-02-A2 a service key gets 403 and confirm amounts must match the plan', async () => {
    const plan = await newPlan();
    const provider = createStubPlatformProvider();
    const deps: StartDeps = { db: appDb, provider, env: ENV };
    await expect(startBilling(service, plan.id, confirm, deps)).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      startBilling(
        session,
        plan.id,
        { tenantId: CLIENT, confirmAmounts: { setupMinor: 3000, monthlyMinor: 2001 } },
        deps
      )
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      startBilling(session, plan.id, confirm, { ...deps, env: { ...ENV, PAYMENTS_ENABLED: false } })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(provider.calls).toEqual([]);
    expect(
      await count(`select count(*) n from billing_subscriptions where plan_id = '${plan.id}'`)
    ).toBe(0);
  });

  it('SPEC-3-02-A2 another client cannot start this plan (the plan is not visible there)', async () => {
    const plan = await newPlan();
    await expect(
      startBilling(
        session,
        plan.id,
        { ...confirm, tenantId: OTHER },
        { db: appDb, provider: createStubPlatformProvider(), env: ENV }
      )
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('SPEC-3-02-A3 starting twice creates one customer, one subscription and one invoice per installment', async () => {
    const plan = await newPlan();
    const provider = createStubPlatformProvider();
    const deps: StartDeps = { db: appDb, provider, env: ENV };
    const first = await startBilling(session, plan.id, confirm, deps);
    await expect(startBilling(session, plan.id, confirm, deps)).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    const byMethod = (m: string) => provider.calls.filter((c) => c.method === m).length;
    expect(byMethod('createCustomer')).toBe(1);
    expect(byMethod('createSubscription')).toBe(1);
    expect(byMethod('createSetupInvoice')).toBe(2);
    const subs = await db.admin`select id, state, stripe_customer_id, stripe_subscription_id
      from billing_subscriptions where plan_id = ${plan.id}`;
    expect(subs.length).toBe(1);
    expect(subs[0]!.id).toBe(first.subscriptionId);
    expect(subs[0]!.state).toBe('pending');
    expect(subs[0]!.stripe_customer_id).toMatch(/^cus_stub_/);
    expect(subs[0]!.stripe_subscription_id).toMatch(/^sub_stub_/);
    const invoices =
      await db.admin`select amount_due_minor::int as a, kind, status from billing_invoices
      where subscription_id = ${first.subscriptionId} order by amount_due_minor`;
    expect(invoices.map((i) => i.a)).toEqual([1000, 1500]);
    expect(invoices.every((i) => i.kind === 'setup' && i.status === 'open')).toBe(true);
    const [p] = await db.admin`select status from billing_plans where id = ${plan.id}`;
    expect(p!.status).toBe('active');
    const [a] = await db.admin`select status, decided_by from billing_actions
      where kind = 'start' and payload->>'planId' = ${plan.id}`;
    expect(a).toMatchObject({ status: 'approved', decided_by: IDS.admin });
    const [profile] =
      await db.admin`select stripe_customer_id from tenant_billing where tenant_id = ${CLIENT}`;
    expect(profile!.stripe_customer_id).toBe(subs[0]!.stripe_customer_id);
  });

  it('SPEC-3-02-A4 a start interrupted at each step resumes to the same end state', async () => {
    const steps = ['createCustomer', 'createProduct', 'createSubscription', 'createSetupInvoice'];
    const endStates: string[] = [];
    for (const failAt of steps) {
      const plan = await newPlan();
      const stub = createStubPlatformProvider();
      let armed = true;
      const flaky = Object.fromEntries(
        Object.entries(stub).map(([k, v]) => [
          k,
          typeof v === 'function'
            ? async (...args: unknown[]) => {
                if (armed && k === failAt) {
                  armed = false;
                  throw new Error(`stripe down at ${k}`);
                }
                return (v as (...a: unknown[]) => unknown)(...args);
              }
            : v
        ])
      ) as unknown as typeof stub;
      const deps: StartDeps = { db: appDb, provider: flaky, env: ENV };
      await expect(startBilling(session, plan.id, confirm, deps)).rejects.toThrow(/stripe down/);
      const [mid] = await db.admin`select status from billing_plans where id = ${plan.id}`;
      expect(mid!.status, failAt).toBe('draft');
      const [failed] = await db.admin`select payload->>'failedStep' as f from billing_actions
        where kind = 'start' and payload->>'planId' = ${plan.id}`;
      expect(failed!.f, failAt).not.toBeNull();
      const res = await startBilling(session, plan.id, confirm, deps);
      expect(res.resumed, failAt).toBe(failAt !== 'createCustomer');
      // Each Stripe object was made once: a re-run reuses the saved step instead of creating again.
      const made = new Set(stub.calls.map((c) => c.idempotencyKey));
      expect(stub.calls.length, failAt).toBe(made.size);
      const [end] = await db.admin`select
          (select count(*) from billing_subscriptions where plan_id = ${plan.id})::int as subs,
          (select count(*) from billing_invoices i join billing_subscriptions s on s.id = i.subscription_id
             where s.plan_id = ${plan.id})::int as invoices,
          (select status from billing_plans where id = ${plan.id}) as plan,
          (select count(*) from billing_actions where kind = 'start' and payload->>'planId' = ${plan.id})::int as actions`;
      endStates.push(JSON.stringify(end));
    }
    expect(new Set(endStates).size).toBe(1);
    expect(JSON.parse(endStates[0]!)).toEqual({ subs: 1, invoices: 2, plan: 'active', actions: 1 });
  });

  it('SPEC-3-02-A6 a live Stripe key is refused before anything is created', async () => {
    const plan = await newPlan();
    const provider = createStubPlatformProvider();
    await expect(
      startBilling(session, plan.id, confirm, {
        db: appDb,
        provider,
        env: { ...ENV, STRIPE_SECRET_KEY: 'sk_live_' + 'x'.repeat(24) }
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(provider.calls).toEqual([]);
    const [p] = await db.admin`select status from billing_plans where id = ${plan.id}`;
    expect(p!.status).toBe('draft');
  });

  it('SPEC-3-02-A9 a service key can draft a plan but drafting never starts billing', async () => {
    const before = await count('select count(*) n from billing_subscriptions');
    const { plan, created } = await createBillingPlanDraft(service, draft({ dealId: DEAL }), {
      db: appDb
    });
    expect(created).toBe(true);
    expect(plan.status).toBe('draft');
    const again = await createBillingPlanDraft(service, draft({ dealId: DEAL }), {
      db: appDb
    });
    expect(again).toMatchObject({ created: false, plan: { id: plan.id } });
    expect(await count('select count(*) n from billing_subscriptions')).toBe(before);
    await expect(
      startBilling(service, plan.id, confirm, {
        db: appDb,
        provider: createStubPlatformProvider(),
        env: ENV
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
