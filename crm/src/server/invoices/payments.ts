import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  invoiceLinks,
  invoices,
  payments,
  paymentSchedules,
  scheduleMilestones
} from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { notify } from '../notifications';
import { withTenant, type TenantContextInput } from '../tenancy';
import { loadInvoice } from './service';
import { postPaymentEntries } from './ledger-post';
import { onInvoicePaymentTx } from '../collections/service';

// SPEC-3-05 sections 5, 6, 11. Two ways in: a person records a payment by hand (Manual, unverified), or
// a verified processor event does (verified). The browser's return from the payment page is neither: it
// never changes state (SPEC-3-05-A3).

export const manualPaymentSchema = z.object({
  amountMinor: z.number().int().positive(),
  method: z.enum(['cash', 'check', 'bank', 'card', 'other']),
  reference: z.string().trim().max(200).nullish(),
  receivedAt: z.iso.datetime().optional(),
  proofFileKey: z.string().max(300).nullish(),
  /** Required: a double click must not record two payments. */
  idempotencyKey: z.string().trim().min(8).max(120)
});
export type ManualPaymentInput = z.input<typeof manualPaymentSchema>;

type Deps = { db?: Db; now?: Date };

export type ApplyPaymentInput = {
  amountMinor: number;
  method: 'card' | 'bank' | 'cash' | 'check' | 'other';
  verified: boolean;
  idempotencyKey: string;
  receivedAt: string;
  reference?: string | null;
  proofFileKey?: string | null;
  connectionId?: string | null;
  providerExternalId?: string | null;
  recordedBy?: string | null;
};

/**
 * Records one payment, posts the ledger, and recomputes the invoice. Idempotent by key: a repeat returns
 * the first row and changes nothing. Overpayment is recorded and flagged, never refunded by itself.
 */
export async function applyPaymentTx(tx: Tx, invoiceId: string, input: ApplyPaymentInput) {
  const [inv] = await tx
    .select()
    .from(invoices)
    .where(eq(invoices.id, invoiceId))
    .for('update')
    .limit(1);
  if (!inv) throw new AppError('NOT_FOUND');
  const [existing] = await tx
    .select()
    .from(payments)
    .where(eq(payments.idempotencyKey, input.idempotencyKey))
    .limit(1);
  if (existing) return { payment: existing, invoice: inv, created: false as const };
  if (inv.status === 'draft' || inv.status === 'void') {
    throw new AppError('CONFLICT', { message: 'This invoice cannot take a payment.' });
  }
  const [payment] = await tx
    .insert(payments)
    .values({
      tenantId: inv.tenantId,
      invoiceId,
      connectionId: input.connectionId ?? null,
      providerExternalId: input.providerExternalId ?? null,
      idempotencyKey: input.idempotencyKey,
      amountMinor: input.amountMinor,
      method: input.method,
      verified: input.verified,
      reference: input.reference ?? null,
      proofFileKey: input.proofFileKey ?? null,
      receivedAt: input.receivedAt,
      recordedBy: input.recordedBy ?? null
    })
    .returning();

  const [sum] = await tx
    .select({ n: sql<string>`coalesce(sum(${payments.amountMinor}), 0)` })
    .from(payments)
    .where(and(eq(payments.invoiceId, invoiceId), eq(payments.status, 'succeeded')));
  const received = Number(sum?.n ?? 0);
  const paid = Math.min(received, inv.totalMinor);
  const over = Math.max(received - inv.totalMinor, 0);
  const status = received >= inv.totalMinor ? 'paid' : 'partially_paid';
  const becamePaid = status === 'paid' && inv.status !== 'paid';
  const [row] = await tx
    .update(invoices)
    .set({
      amountPaidMinor: paid,
      overpaidMinor: over,
      status,
      paidAt: becamePaid ? input.receivedAt : inv.paidAt,
      updatedAt: sql`now()`
    })
    .where(eq(invoices.id, invoiceId))
    .returning();

  await postPaymentEntries(tx, row!, payment!);
  // SPEC-3-09: a payment cancels waiting reminders; a paid invoice closes its collections case.
  await onInvoicePaymentTx(tx, invoiceId, status);
  await audit(tx, {
    action: input.verified ? 'invoice.payment_verified' : 'invoice.payment_recorded',
    entity: 'invoice',
    entityId: invoiceId,
    after: { paymentId: payment!.id, amountMinor: input.amountMinor, verified: input.verified }
  });
  const actor = input.verified
    ? { type: 'system' as const }
    : { type: 'user' as const, id: input.recordedBy ?? undefined };
  await emitEvent(tx, {
    name: 'invoice.payment_recorded',
    tenantId: row!.tenantId,
    actor,
    payload: { invoiceId, paymentId: payment!.id, verified: input.verified }
  });
  await emitEvent(tx, {
    name: status === 'paid' ? 'invoice.paid' : 'invoice.partially_paid',
    tenantId: row!.tenantId,
    actor,
    payload: { invoiceId, paymentId: payment!.id }
  });
  if (over > 0) {
    await notify(tx, {
      type: 'action_needed',
      title: `Invoice ${row!.number} was overpaid`,
      body: 'The extra amount was recorded. Nothing was refunded. Decide whether to refund it.',
      link: `/dashboard/invoices/${invoiceId}`
    });
  }
  if (becamePaid) {
    // Paid links expire 90 days later (SPEC-3-05 section 12).
    await tx
      .update(invoiceLinks)
      .set({ expiresAt: sql`least(expires_at, now() + interval '90 days')` })
      .where(and(eq(invoiceLinks.invoiceId, invoiceId), sql`revoked_at is null`));
    await completeMilestoneTx(tx, row!.scheduleMilestoneId);
  }
  return { payment: payment!, invoice: row!, created: true as const };
}

/** SPEC-3-06: a paid milestone invoice marks its milestone, and completes the schedule when all are done. */
async function completeMilestoneTx(tx: Tx, milestoneId: string | null) {
  if (!milestoneId) return;
  const [m] = await tx
    .update(scheduleMilestones)
    .set({ status: 'paid' })
    .where(eq(scheduleMilestones.id, milestoneId))
    .returning();
  if (!m) return;
  await emitEvent(tx, {
    name: 'schedule.milestone_paid',
    tenantId: m.tenantId,
    actor: { type: 'system' },
    payload: { scheduleId: m.scheduleId, milestoneId: m.id }
  });
  const open = await tx
    .select({ id: scheduleMilestones.id })
    .from(scheduleMilestones)
    .where(
      and(
        eq(scheduleMilestones.scheduleId, m.scheduleId),
        sql`${scheduleMilestones.status} not in ('paid','canceled')`
      )
    )
    .limit(1);
  if (open.length === 0) {
    await tx
      .update(paymentSchedules)
      .set({ status: 'completed', updatedAt: sql`now()` })
      .where(and(eq(paymentSchedules.id, m.scheduleId), eq(paymentSchedules.status, 'active')));
    await emitEvent(tx, {
      name: 'schedule.completed',
      tenantId: m.tenantId,
      actor: { type: 'system' },
      payload: { scheduleId: m.scheduleId }
    });
  }
}

/** A person records cash, a check or a bank transfer. Always labeled unverified (SPEC-3-05-A9). */
export async function recordManualPayment(
  ctx: TenantContextInput,
  invoiceId: string,
  input: ManualPaymentInput,
  deps: Deps = {}
) {
  const body = manualPaymentSchema.parse(input);
  if (ctx.role === 'system') throw new AppError('FORBIDDEN');
  const now = deps.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const { invoice } = await loadInvoice(tx, invoiceId);
      const balance = invoice.totalMinor - invoice.amountPaidMinor;
      const key = `manual:${invoiceId}:${body.idempotencyKey}`;
      const [again] = await tx
        .select()
        .from(payments)
        .where(eq(payments.idempotencyKey, key))
        .limit(1);
      if (again) return { payment: again, invoice, created: false as const };
      if (body.amountMinor > balance) {
        throw new ValidationError({ amountMinor: ['over_balance'] });
      }
      return applyPaymentTx(tx, invoiceId, {
        amountMinor: body.amountMinor,
        method: body.method,
        verified: false,
        idempotencyKey: key,
        receivedAt: body.receivedAt ?? now.toISOString(),
        reference: body.reference,
        proofFileKey: body.proofFileKey,
        recordedBy: ctx.userId ?? null
      });
    },
    { db: deps.db }
  );
}

/**
 * Entry point for a verified processor event (SPEC-3-01 routes it here after the signature check and
 * the connection lookup). The caller has already proven the event is real; this only applies it.
 */
export async function applyVerifiedPayment(
  tenantId: string,
  event: {
    invoiceId: string;
    connectionId: string;
    providerExternalId: string;
    amountMinor: number;
    currency: string;
    method?: 'card' | 'bank';
    occurredAt: string;
  },
  deps: Deps = {}
) {
  if (event.currency !== 'USD') {
    throw new AppError('VALIDATION_FAILED', { message: 'Currency mismatch.' });
  }
  return withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      applyPaymentTx(tx, event.invoiceId, {
        amountMinor: event.amountMinor,
        method: event.method ?? 'card',
        verified: true,
        idempotencyKey: `pe:${event.connectionId}:${event.providerExternalId}`,
        receivedAt: event.occurredAt,
        connectionId: event.connectionId,
        providerExternalId: event.providerExternalId
      }),
    { db: deps.db }
  );
}
