import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db, Tx } from '../db/client';
import { getWorkerDb } from '../db/client';
import {
  billingActions,
  billingInvoices,
  billingPlans,
  billingSubscriptions,
  tenants
} from '../db/schema';
import { getEnv } from '../env';
import { AppError, ValidationError } from '../errors';
import { withSystem, withTenant } from '../tenancy';
import { updateBillingProfile } from './index';
import {
  assertConfirmedAmounts,
  assertTestModeOnly,
  assertValidPlan,
  canTransition,
  nextAutomaticState,
  type ScheduleItem,
  type SubscriptionState
} from './kynetic-billing-state';
import { getPlatformBillingProvider, type PlatformBillingProvider } from './platform-provider';

// SPEC-3-02. Kynetic billing its clients through Stripe, test mode only. Admin only (SECURITY F-99).
// Flow: a draft plan with typed amounts (admin or the MCP draft tool) -> an admin's own click starts
// billing (a resumable saga) -> verified webhooks move state (money-webhooks.ts) -> the daily job moves
// past_due to grace to suspension_proposed and never further: suspending needs an admin's decision.

/** Who is acting. `session` is a signed-in admin in the portal; `service` is the admin API key (MCP). */
export type BillingAdmin = { userId: string; via: 'session' | 'service' };

const scheduleItemSchema = z.strictObject({
  label: z.string().trim().min(1).max(120),
  amountMinor: z.number().int().min(0),
  trigger: z.enum(['on_start', 'on_go_live', 'date']),
  dueOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
});

export const billingPlanDraftSchema = z.strictObject({
  tenantId: z.uuid(),
  dealId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(200),
  setupMinor: z.number().int().min(0),
  setupSchedule: z.array(scheduleItemSchema).max(24),
  monthlyMinor: z.number().int().min(0),
  graceDays: z.number().int().min(0).max(365),
  billingStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
});
export type BillingPlanDraftInput = z.input<typeof billingPlanDraftSchema>;

export const startBillingSchema = z.strictObject({
  tenantId: z.uuid(),
  confirmAmounts: z.strictObject({
    setupMinor: z.number().int().min(0),
    monthlyMinor: z.number().int().min(0)
  })
});

export const decideBillingActionSchema = z.strictObject({
  tenantId: z.uuid(),
  decision: z.enum(['approve', 'reject'])
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields: Record<string, string[]> = {};
  for (const i of r.error.issues) (fields[String(i.path[0] ?? '_')] ??= []).push(i.message);
  throw new ValidationError(fields);
}

const adminCtx = (admin: BillingAdmin, tenantId: string) => ({
  tenantId,
  userId: admin.userId,
  role: 'admin' as const
});

/**
 * Creates a draft plan, or returns the open draft for the same client and deal (idempotent while draft).
 * Drafting never reaches Stripe and never starts billing; the MCP tool can call only this.
 */
export async function createBillingPlanDraft(
  admin: BillingAdmin,
  input: unknown,
  opts: { db?: Db } = {}
) {
  const plan = parse(billingPlanDraftSchema, input);
  assertValidPlan({
    setupMinor: plan.setupMinor,
    monthlyMinor: plan.monthlyMinor,
    graceDays: plan.graceDays,
    setupSchedule: plan.setupSchedule as ScheduleItem[]
  });
  return withTenant(
    adminCtx(admin, plan.tenantId),
    async (tx) => {
      if (plan.dealId) {
        const [open] = await tx
          .select()
          .from(billingPlans)
          .where(and(eq(billingPlans.dealId, plan.dealId), eq(billingPlans.status, 'draft')))
          .limit(1);
        if (open) return { plan: open, created: false };
      }
      const [row] = await tx
        .insert(billingPlans)
        .values({
          tenantId: plan.tenantId,
          dealId: plan.dealId ?? null,
          name: plan.name,
          setupMinor: plan.setupMinor,
          setupSchedule: plan.setupSchedule,
          monthlyMinor: plan.monthlyMinor,
          graceDays: plan.graceDays,
          billingStartDate: plan.billingStartDate ?? null,
          createdBy: admin.userId
        })
        .returning();
      return { plan: row!, created: true };
    },
    opts
  );
}

type SagaState = {
  planId: string;
  customerId?: string;
  productId?: string;
  subscriptionId?: string;
  invoices?: Record<string, string>;
  failedStep?: string | null;
};

export type StartDeps = {
  db?: Db;
  provider?: PlatformBillingProvider;
  env?: {
    PAYMENTS_ENABLED: boolean;
    PROVIDER_MODE: 'live' | 'stub';
    STRIPE_SECRET_KEY?: string;
  };
  /** Profile write for tenant_billing.stripe_customer_id; tests may pass a no-op. */
  saveCustomerOnProfile?: (
    admin: BillingAdmin,
    tenantId: string,
    customerId: string,
    db?: Db
  ) => Promise<void>;
};

const stepKey = (planId: string, step: string) => `plan-${planId}-start-${step}`;

/**
 * Starts billing for one plan: Stripe customer, product and monthly subscription, and one invoice for each
 * setup installment due on start. Only a signed-in admin's own click may run it (service keys get 403).
 * It is a saga: each finished step is saved on the `start` action row, and every Stripe create carries an
 * idempotency key, so running it again after a failure resumes and never makes a second object.
 */
export async function startBilling(
  admin: BillingAdmin,
  planId: string,
  input: unknown,
  deps: StartDeps = {}
): Promise<{ subscriptionId: string; resumed: boolean }> {
  if (admin.via !== 'session')
    throw new AppError('FORBIDDEN', { message: 'Only an admin in the portal can start billing.' });
  parse(z.uuid(), planId);
  const body = parse(startBillingSchema, input);
  const env = deps.env ?? getEnv();
  if (!env.PAYMENTS_ENABLED)
    throw new AppError('FORBIDDEN', { message: 'Payments are off. Test mode only.' });
  try {
    assertTestModeOnly({ keys: [env.STRIPE_SECRET_KEY] });
  } catch {
    throw new AppError('FORBIDDEN', { message: 'A live Stripe key is configured; refusing.' });
  }
  const provider = deps.provider ?? getPlatformBillingProvider(env);
  const ctx = adminCtx(admin, body.tenantId);
  const run = <T>(fn: (tx: Tx) => Promise<T>) => withTenant(ctx, fn, { db: deps.db });

  const { plan, action, tenantName } = await run(async (tx) => {
    const [p] = await tx
      .select()
      .from(billingPlans)
      .where(eq(billingPlans.id, planId))
      .for('update')
      .limit(1);
    if (!p) throw new AppError('NOT_FOUND');
    if (p.status !== 'draft')
      throw new AppError('CONFLICT', { message: 'This plan has already started or ended.' });
    assertConfirmedAmounts(p, body.confirmAmounts);
    assertValidPlan({
      setupMinor: p.setupMinor,
      monthlyMinor: p.monthlyMinor,
      graceDays: p.graceDays,
      setupSchedule: p.setupSchedule as ScheduleItem[]
    });
    let [a] = await tx
      .select()
      .from(billingActions)
      .where(
        and(
          eq(billingActions.kind, 'start'),
          eq(billingActions.status, 'proposed'),
          sql`${billingActions.payload}->>'planId' = ${planId}`
        )
      )
      .limit(1);
    a ??= (
      await tx
        .insert(billingActions)
        .values({
          tenantId: body.tenantId,
          kind: 'start',
          proposedBy: admin.userId,
          payload: { planId } satisfies SagaState
        })
        .returning()
    )[0]!;
    const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
    return { plan: p, action: a, tenantName: t?.name ?? p.name };
  });

  const state: SagaState = { ...(action.payload as SagaState), planId };
  const resumed = Boolean(state.customerId);
  const save = (patch: Partial<SagaState>) => {
    Object.assign(state, patch);
    return run((tx) =>
      tx
        .update(billingActions)
        .set({ payload: { ...state } })
        .where(eq(billingActions.id, action.id))
    );
  };
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      await save({ failedStep: name });
      throw e;
    }
  };

  // 1. Customer, then the local subscription row so webhooks for this customer can be routed.
  if (!state.customerId) {
    const c = await step('customer', () =>
      provider.createCustomer(
        { name: tenantName, tenantId: body.tenantId, planId },
        stepKey(planId, 'customer')
      )
    );
    await save({ customerId: c.id, failedStep: null });
  }
  const customerId = state.customerId!;
  const localSubId = await run(async (tx) => {
    const [existing] = await tx
      .select({ id: billingSubscriptions.id })
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.planId, planId))
      .limit(1);
    if (existing) return existing.id;
    const [row] = await tx
      .insert(billingSubscriptions)
      .values({ tenantId: body.tenantId, planId, stripeCustomerId: customerId, state: 'pending' })
      .returning({ id: billingSubscriptions.id });
    return row!.id;
  });
  await step('profile', () =>
    (deps.saveCustomerOnProfile ?? saveCustomerOnProfile)(admin, body.tenantId, customerId, deps.db)
  );

  // 2. Monthly subscription (only when the plan has a monthly amount).
  if (plan.monthlyMinor > 0) {
    if (!state.productId) {
      const p = await step('product', () =>
        provider.createProduct({ name: plan.name, planId }, stepKey(planId, 'product'))
      );
      await save({ productId: p.id, failedStep: null });
    }
    if (!state.subscriptionId) {
      const s = await step('subscription', () =>
        provider.createSubscription(
          {
            customerId,
            productId: state.productId!,
            monthlyMinor: plan.monthlyMinor,
            planId
          },
          stepKey(planId, 'subscription')
        )
      );
      await save({ subscriptionId: s.id, failedStep: null });
      await run((tx) =>
        tx
          .update(billingSubscriptions)
          .set({
            stripeSubscriptionId: s.id,
            currentPeriodEnd: s.currentPeriodEnd,
            updatedAt: new Date().toISOString()
          })
          .where(eq(billingSubscriptions.id, localSubId))
      );
    }
  }

  // 3. One invoice per setup installment due on start. Go-live and dated installments wait (BUILD-NOTES).
  const schedule = plan.setupSchedule as ScheduleItem[];
  for (const [i, item] of schedule.entries()) {
    if (item.trigger !== 'on_start' || item.amountMinor === 0) continue;
    if (state.invoices?.[String(i)]) continue;
    const inv = await step(`invoice-${i}`, () =>
      provider.createSetupInvoice(
        {
          customerId,
          amountMinor: item.amountMinor,
          description: item.label,
          planId,
          scheduleIndex: i
        },
        stepKey(planId, `setup-${i}`)
      )
    );
    await save({ invoices: { ...state.invoices, [String(i)]: inv.id }, failedStep: null });
    await run(async (tx) => {
      await tx
        .insert(billingInvoices)
        .values({
          tenantId: body.tenantId,
          subscriptionId: localSubId,
          stripeInvoiceId: inv.id,
          kind: 'setup',
          amountDueMinor: item.amountMinor,
          status: 'open',
          hostedInvoiceUrl: inv.hostedInvoiceUrl,
          dueOn: item.dueOn ?? null
        })
        .onConflictDoNothing({ target: billingInvoices.stripeInvoiceId });
    });
  }

  // 4. Done: the plan is active and the start action is recorded as the admin's approved decision.
  await run(async (tx) => {
    await tx.update(billingPlans).set({ status: 'active' }).where(eq(billingPlans.id, planId));
    await tx
      .update(billingActions)
      .set({
        status: 'approved',
        decidedBy: admin.userId,
        decidedAt: new Date().toISOString(),
        payload: { ...state, failedStep: null }
      })
      .where(eq(billingActions.id, action.id));
  });
  return { subscriptionId: localSubId, resumed };
}

async function saveCustomerOnProfile(
  admin: BillingAdmin,
  tenantId: string,
  customerId: string,
  db?: Db
) {
  await updateBillingProfile(
    { id: admin.userId, kyneticRole: 'admin' },
    { tenantId, stripeCustomerId: customerId },
    { db }
  );
}

/** One client's Kynetic billing: plans, subscriptions, invoices and pending actions. Admin only. */
export async function getClientBillingState(
  admin: BillingAdmin,
  tenantId: string,
  opts: { db?: Db } = {}
) {
  parse(z.uuid(), tenantId);
  return withTenant(
    adminCtx(admin, tenantId),
    async (tx) => ({
      plans: await tx.select().from(billingPlans).orderBy(desc(billingPlans.createdAt)),
      subscriptions: await tx.select().from(billingSubscriptions),
      invoices: await tx.select().from(billingInvoices).orderBy(desc(billingInvoices.createdAt)),
      pendingActions: await tx
        .select()
        .from(billingActions)
        .where(eq(billingActions.status, 'proposed'))
    }),
    opts
  );
}

/**
 * An admin's decision on a proposed action. Approving a suspension is the only way a client reaches
 * `suspended`. Rejecting leaves the subscription where it is; the daily job does not propose again.
 */
export async function decideBillingAction(
  admin: BillingAdmin,
  actionId: string,
  input: unknown,
  opts: { db?: Db } = {}
) {
  if (admin.via !== 'session')
    throw new AppError('FORBIDDEN', { message: 'Only an admin in the portal can decide this.' });
  parse(z.uuid(), actionId);
  const body = parse(decideBillingActionSchema, input);
  return withTenant(
    adminCtx(admin, body.tenantId),
    async (tx) => {
      const [a] = await tx
        .select()
        .from(billingActions)
        .where(eq(billingActions.id, actionId))
        .for('update')
        .limit(1);
      if (!a) throw new AppError('NOT_FOUND');
      if (a.status !== 'proposed')
        throw new AppError('CONFLICT', { message: 'This action was already decided.' });
      if (a.kind !== 'suspend')
        throw new AppError('CONFLICT', { message: 'Only suspension proposals are decided here.' });
      const now = new Date().toISOString();
      if (body.decision === 'approve') {
        const subId = (a.payload as { subscriptionId?: string }).subscriptionId;
        const [sub] = subId
          ? await tx
              .select()
              .from(billingSubscriptions)
              .where(eq(billingSubscriptions.id, subId))
              .for('update')
              .limit(1)
          : [];
        if (!sub || !canTransition(sub.state as SubscriptionState, 'suspended'))
          throw new AppError('CONFLICT', {
            message: 'The subscription can no longer be suspended.'
          });
        await tx
          .update(billingSubscriptions)
          .set({ state: 'suspended', updatedAt: now })
          .where(eq(billingSubscriptions.id, sub.id));
      }
      const [row] = await tx
        .update(billingActions)
        .set({
          status: body.decision === 'approve' ? 'approved' : 'rejected',
          decidedBy: admin.userId,
          decidedAt: now
        })
        .where(eq(billingActions.id, a.id))
        .returning();
      return row!;
    },
    opts
  );
}

/**
 * The `billing.daily` job body. Moves past_due to grace, and grace to suspension_proposed once the plan's
 * grace days have passed since the first failure, with one proposed `suspend` action for an admin. It
 * never sets `suspended`.
 */
export async function runBillingDaily(
  opts: { db?: Db; now?: Date } = {}
): Promise<{ moved: number; proposed: number }> {
  const db = opts.db ?? getWorkerDb();
  const now = opts.now ?? new Date();
  const due = await withSystem(
    async (tx) =>
      (await tx.execute(
        sql`select tenant_id, subscription_id from billing_due_subscriptions()`
      )) as unknown as { tenant_id: string; subscription_id: string }[],
    { db }
  );
  let moved = 0;
  let proposed = 0;
  for (const d of due) {
    await withTenant(
      { tenantId: d.tenant_id, role: 'system' },
      async (tx) => {
        const [sub] = await tx
          .select()
          .from(billingSubscriptions)
          .where(eq(billingSubscriptions.id, d.subscription_id))
          .for('update')
          .limit(1);
        if (!sub || !['past_due', 'grace'].includes(sub.state)) return;
        const [plan] = await tx
          .select({ graceDays: billingPlans.graceDays })
          .from(billingPlans)
          .where(eq(billingPlans.id, sub.planId))
          .limit(1);
        const from = sub.state as SubscriptionState;
        const to = nextAutomaticState(from, {
          pastDueSince: sub.pastDueSince ? new Date(sub.pastDueSince) : null,
          graceDays: plan?.graceDays ?? Number.POSITIVE_INFINITY,
          now
        });
        if (to === from || !canTransition(from, to) || to === 'suspended') return;
        await tx
          .update(billingSubscriptions)
          .set({ state: to, updatedAt: now.toISOString() })
          .where(eq(billingSubscriptions.id, sub.id));
        moved++;
        if (to === 'suspension_proposed') {
          const open = await tx
            .select({ id: billingActions.id })
            .from(billingActions)
            .where(
              and(
                eq(billingActions.kind, 'suspend'),
                inArray(billingActions.status, ['proposed']),
                sql`${billingActions.payload}->>'subscriptionId' = ${sub.id}`
              )
            )
            .limit(1);
          if (!open.length) {
            await tx.insert(billingActions).values({
              tenantId: d.tenant_id,
              kind: 'suspend',
              proposedBy: 'system',
              payload: { subscriptionId: sub.id, reason: 'grace_ended' }
            });
            proposed++;
          }
        }
      },
      { db }
    );
  }
  return { moved, proposed };
}
