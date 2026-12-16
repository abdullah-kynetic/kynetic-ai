import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { invoices, payments, refunds } from '../db/schema';
import { getEnv } from '../env';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { notify } from '../notifications';
import type { Ctx, PaymentProvider } from '../payments/adapters';
import { withTenant, type TenantContextInput } from '../tenancy';
import { postRefundEntries } from './ledger-post';
import { actorOf, assertOwnerSession } from './service';

// SPEC-3-05 sections 5 and 9. A refund is human-only: it needs a signed-in owner (never a service token
// or the system role), REFUNDS_ENABLED, and the amount typed back. Money moves at the processor first;
// the ledger and the invoice change only when the verified event arrives. Manual refunds are recorded at
// once and labeled unverified.

export const refundInputSchema = z.object({
  paymentId: z.uuid(),
  amountMinor: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(8).max(120),
  /** The dialog makes the owner type the amount; the server checks it matches. */
  confirmAmountMinor: z.number().int().positive()
});
export type RefundInput = z.input<typeof refundInputSchema>;

type Deps = {
  db?: Db;
  now?: Date;
  provider?: { adapter: PaymentProvider; ctx: Ctx };
  refundsEnabled?: boolean;
};

/** Sets invoice.amount_refunded_minor from the succeeded refunds and posts the offsetting entries. */
async function finishRefund(tx: Tx, refundId: string, at: string) {
  const [ref] = await tx
    .update(refunds)
    .set({ status: 'succeeded' })
    .where(and(eq(refunds.id, refundId), ne(refunds.status, 'succeeded')))
    .returning();
  if (!ref) return null; // already applied
  const [pay] = await tx.select().from(payments).where(eq(payments.id, ref.paymentId)).limit(1);
  const [sum] = await tx
    .select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)` })
    .from(refunds)
    .where(and(eq(refunds.invoiceId, ref.invoiceId), eq(refunds.status, 'succeeded')));
  const [inv] = await tx
    .update(invoices)
    .set({ amountRefundedMinor: Number(sum?.n ?? 0), updatedAt: sql`now()` })
    .where(eq(invoices.id, ref.invoiceId))
    .returning();
  await postRefundEntries(tx, inv!, pay!, ref, at);
  await audit(tx, {
    action: 'invoice.refund_succeeded',
    entity: 'invoice',
    entityId: ref.invoiceId,
    after: { refundId: ref.id, amountMinor: ref.amountMinor }
  });
  await emitEvent(tx, {
    name: 'money.refund.succeeded',
    tenantId: ref.tenantId,
    actor: { type: 'system' },
    payload: { invoiceId: ref.invoiceId, refundId: ref.id }
  });
  return ref;
}

export async function requestRefund(
  ctx: TenantContextInput,
  invoiceId: string,
  input: RefundInput,
  deps: Deps = {}
) {
  const body = refundInputSchema.parse(input);
  // Never a service token, never staff, never the system role, never an anonymous caller.
  assertOwnerSession(ctx);
  if (!(deps.refundsEnabled ?? getEnv().REFUNDS_ENABLED)) {
    throw new AppError('CONFLICT', { message: 'Refunds are not switched on.' });
  }
  if (body.confirmAmountMinor !== body.amountMinor) {
    throw new ValidationError({ confirmAmountMinor: ['does_not_match'] });
  }
  const now = deps.now ?? new Date();

  const prep = await withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const [again] = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.idempotencyKey, `ref:${invoiceId}:${body.idempotencyKey}`))
        .limit(1);
      if (again) return { again } as const;
      const [pay] = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.id, body.paymentId), eq(payments.invoiceId, invoiceId)))
        .for('update')
        .limit(1);
      if (!pay || pay.status !== 'succeeded') throw new AppError('NOT_FOUND');
      const [taken] = await tx
        .select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)` })
        .from(refunds)
        .where(and(eq(refunds.paymentId, pay.id), ne(refunds.status, 'failed')));
      if (body.amountMinor > pay.amountMinor - Number(taken?.n ?? 0)) {
        throw new ValidationError({ amountMinor: ['over_payment'] });
      }
      const [ref] = await tx
        .insert(refunds)
        .values({
          tenantId: pay.tenantId,
          paymentId: pay.id,
          invoiceId,
          amountMinor: body.amountMinor,
          reason: body.reason,
          idempotencyKey: `ref:${invoiceId}:${body.idempotencyKey}`,
          requestedBy: ctx.userId
        })
        .returning();
      await audit(tx, {
        action: 'invoice.refund_requested',
        entity: 'invoice',
        entityId: invoiceId,
        after: { refundId: ref!.id, amountMinor: body.amountMinor }
      });
      await emitEvent(tx, {
        name: 'money.refund.created',
        tenantId: ref!.tenantId,
        actor: actorOf(ctx),
        payload: { invoiceId, refundId: ref!.id }
      });
      if (!pay.verified) {
        await finishRefund(tx, ref!.id, now.toISOString());
        return { ref: ref!, pay, done: true } as const;
      }
      return { ref: ref!, pay, done: false } as const;
    },
    { db: deps.db }
  );
  if ('again' in prep) return prep.again!;
  if (prep.done) return { ...prep.ref, status: 'succeeded' as const };

  // Online payment: ask the processor, then wait for the verified event.
  if (!deps.provider || !prep.pay.providerExternalId) {
    await markFailed(ctx, prep.ref.id, deps.db, 'no processor to refund through');
    throw new AppError('PROVIDER_ERROR');
  }
  try {
    const out = await deps.provider.adapter.refund(deps.provider.ctx, {
      paymentExternalId: prep.pay.providerExternalId,
      amountMinor: body.amountMinor,
      idempotencyKey: `refund-${prep.ref.id}`
    });
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(refunds)
          .set({ providerExternalId: out.externalId })
          .where(eq(refunds.id, prep.ref.id)),
      { db: deps.db }
    );
    return { ...prep.ref, providerExternalId: out.externalId };
  } catch (cause) {
    await markFailed(ctx, prep.ref.id, deps.db, 'the processor refused the refund');
    throw new AppError('PROVIDER_ERROR', { cause });
  }
}

async function markFailed(
  ctx: TenantContextInput,
  refundId: string,
  db: Db | undefined,
  why: string
) {
  await withTenant(
    ctx,
    async (tx) => {
      const [r] = await tx
        .update(refunds)
        .set({ status: 'failed' })
        .where(and(eq(refunds.id, refundId), eq(refunds.status, 'pending')))
        .returning();
      if (!r) return;
      await notify(tx, {
        type: 'action_needed',
        title: 'A refund failed',
        body: `Nothing was refunded: ${why}. You can try again.`,
        link: `/dashboard/invoices/${r.invoiceId}`
      });
    },
    { db }
  );
}

/** The verified processor event for a refund (SPEC-3-01 routes it here). Idempotent. */
export async function applyVerifiedRefund(
  tenantId: string,
  event: { refundId: string; occurredAt: string },
  deps: { db?: Db } = {}
) {
  return withTenant(
    { tenantId, role: 'system' },
    (tx) => finishRefund(tx, event.refundId, event.occurredAt),
    { db: deps.db }
  );
}
