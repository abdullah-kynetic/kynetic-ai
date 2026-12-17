import { assertTaxAcknowledged } from '../tax/settings';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  invoiceLines,
  invoiceLinks,
  invoices,
  payments,
  refunds,
  scheduleMilestones
} from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import type { Ctx, PaymentProvider } from '../payments/adapters';
import { nextDocNumber } from '../quotes/numbering';
import { computeTotals, lineInputSchema } from '../quotes/totals';
import { withTenant, type TenantContextInput } from '../tenancy';
import { postIssued, postVoid } from './ledger-post';

// SPEC-3-05. Drafts are editable; an issued invoice is frozen (the database refuses edits). Money
// movement is never done here: payments and refunds are in payments.ts and refunds.ts.

export const INVOICE_KINDS = ['invoice', 'deposit', 'milestone'] as const;

export const invoiceInputSchema = z.object({
  contactId: z.uuid().nullish(),
  dealId: z.uuid().nullish(),
  quoteId: z.uuid().nullish(),
  kind: z.enum(INVOICE_KINDS).default('invoice'),
  taxRateBps: z.number().int().min(0).max(2500).default(0),
  dueOn: z.iso.date().nullish(),
  termsText: z.string().max(20000).nullish(),
  lines: z.array(lineInputSchema).max(200)
});
export type InvoiceInput = z.input<typeof invoiceInputSchema>;

type Deps = { db?: Db; now?: Date };
export const actorOf = (ctx: TenantContextInput) =>
  ctx.role === 'system' ? { type: 'system' as const } : { type: 'user' as const, id: ctx.userId };

/**
 * Refund and void need a signed-in owner (or a Kynetic admin acting in a write view-as session). Staff,
 * the system role, service tokens and anonymous callers are refused (SPEC-3-05 sections 4 and 5).
 */
export function assertOwnerSession(ctx: TenantContextInput): void {
  if (!ctx.userId || (ctx.role !== 'owner' && ctx.role !== 'admin')) {
    throw new AppError('FORBIDDEN');
  }
}

export async function loadInvoice(tx: Tx, id: string) {
  const [invoice] = await tx
    .select()
    .from(invoices)
    .where(and(eq(invoices.id, id), isNull(invoices.deletedAt)))
    .limit(1);
  if (!invoice) throw new AppError('NOT_FOUND');
  const lines = await tx
    .select()
    .from(invoiceLines)
    .where(eq(invoiceLines.invoiceId, id))
    .orderBy(asc(invoiceLines.position));
  return { invoice, lines };
}
export type InvoiceDetail = Awaited<ReturnType<typeof loadInvoice>>;

/** Creates a draft inside the caller's transaction. Used by the API, quote conversion and milestones. */
export async function createInvoiceDraftTx(
  tx: Tx,
  input: InvoiceInput & { scheduleMilestoneId?: string | null },
  by: { userId?: string; actor: ReturnType<typeof actorOf> }
): Promise<InvoiceDetail> {
  const parsed = invoiceInputSchema.parse(input);
  const totals = computeTotals(parsed.lines, parsed.taxRateBps);
  const [row] = await tx
    .insert(invoices)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      quoteId: parsed.quoteId ?? null,
      contactId: parsed.contactId ?? null,
      dealId: parsed.dealId ?? null,
      scheduleMilestoneId: input.scheduleMilestoneId ?? null,
      kind: parsed.kind,
      taxRateBps: parsed.taxRateBps,
      subtotalMinor: totals.subtotalMinor,
      taxMinor: totals.taxMinor,
      totalMinor: totals.totalMinor,
      dueOn: parsed.dueOn ?? null,
      termsText: parsed.termsText ?? null,
      createdBy: by.userId ?? null
    })
    .returning();
  if (totals.lines.length > 0) {
    await tx.insert(invoiceLines).values(
      totals.lines.map((l) => ({
        tenantId: row!.tenantId,
        invoiceId: row!.id,
        position: l.position,
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        lineTotalMinor: l.lineTotalMinor,
        taxable: l.taxable
      }))
    );
  }
  await audit(tx, { action: 'invoice.create', entity: 'invoice', entityId: row!.id });
  await emitEvent(tx, {
    name: 'invoice.drafted',
    tenantId: row!.tenantId,
    actor: by.actor,
    payload: { invoiceId: row!.id, kind: parsed.kind }
  });
  return loadInvoice(tx, row!.id);
}

export async function createInvoice(ctx: TenantContextInput, input: InvoiceInput, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return createInvoiceDraftTx(tx, input, { userId: ctx.userId, actor: actorOf(ctx) });
    },
    { db: deps.db }
  );
}

export async function updateInvoice(
  ctx: TenantContextInput,
  id: string,
  patch: Partial<InvoiceInput>,
  deps: Deps = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const cur = await loadInvoice(tx, id);
      if (cur.invoice.status !== 'draft') {
        throw new AppError('CONFLICT', { message: 'Only a draft invoice can be edited.' });
      }
      const merged = invoiceInputSchema.parse({
        contactId: patch.contactId === undefined ? cur.invoice.contactId : patch.contactId,
        dealId: patch.dealId === undefined ? cur.invoice.dealId : patch.dealId,
        quoteId: cur.invoice.quoteId,
        kind: cur.invoice.kind,
        taxRateBps: patch.taxRateBps ?? cur.invoice.taxRateBps,
        dueOn: patch.dueOn === undefined ? cur.invoice.dueOn : patch.dueOn,
        termsText: patch.termsText === undefined ? cur.invoice.termsText : patch.termsText,
        lines:
          patch.lines ??
          cur.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            taxable: l.taxable
          }))
      });
      const totals = computeTotals(merged.lines, merged.taxRateBps);
      await tx.delete(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      if (totals.lines.length > 0) {
        await tx.insert(invoiceLines).values(
          totals.lines.map((l) => ({
            tenantId: cur.invoice.tenantId,
            invoiceId: id,
            position: l.position,
            description: l.description,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            lineTotalMinor: l.lineTotalMinor,
            taxable: l.taxable
          }))
        );
      }
      await tx
        .update(invoices)
        .set({
          contactId: merged.contactId ?? null,
          dealId: merged.dealId ?? null,
          taxRateBps: merged.taxRateBps,
          dueOn: merged.dueOn ?? null,
          termsText: merged.termsText ?? null,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          updatedAt: sql`now()`
        })
        .where(eq(invoices.id, id));
      await audit(tx, { action: 'invoice.update', entity: 'invoice', entityId: id });
      return loadInvoice(tx, id);
    },
    { db: deps.db }
  );
}

export async function getInvoice(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const detail = await loadInvoice(tx, id);
      const pays = await tx
        .select()
        .from(payments)
        .where(eq(payments.invoiceId, id))
        .orderBy(asc(payments.receivedAt));
      const refs = await tx
        .select()
        .from(refunds)
        .where(eq(refunds.invoiceId, id))
        .orderBy(asc(refunds.createdAt));
      return { ...detail, payments: pays, refunds: refs };
    },
    { db: deps.db }
  );
}

export async function listInvoices(
  ctx: TenantContextInput,
  filter: { status?: string; limit?: number } = {},
  deps: Deps = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return tx
        .select()
        .from(invoices)
        .where(
          and(
            isNull(invoices.deletedAt),
            filter.status ? eq(invoices.status, filter.status) : undefined
          )
        )
        .orderBy(desc(invoices.createdAt))
        .limit(Math.min(filter.limit ?? 50, 200));
    },
    { db: deps.db }
  );
}

export type IssueOptions = Deps & {
  /** A connected processor adapter with `paymentLink`. Manual (or none) issues without a link. */
  provider?: { adapter: PaymentProvider; ctx: Ctx };
  /** Test seam. Defaults to PAYMENTS_ENABLED. */
  paymentsEnabled?: boolean;
};

/**
 * Freezes the totals, assigns the gapless number and posts the receivable to the ledger. When a
 * processor adapter is given, PAYMENTS_ENABLED must be on and the payment request is created before
 * anything is written: a processor failure leaves the invoice a draft (SPEC-3-05 section 11).
 */
export async function issueInvoice(ctx: TenantContextInput, id: string, opts: IssueOptions = {}) {
  const now = opts.now ?? new Date();
  const first = await withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      return loadInvoice(tx, id);
    },
    { db: opts.db }
  );
  if (first.invoice.status !== 'draft')
    throw new AppError('CONFLICT', { message: 'Already issued.' });
  if (first.lines.length === 0 || first.invoice.totalMinor <= 0) {
    throw new AppError('CONFLICT', { message: 'Add at least one line with an amount first.' });
  }

  let link: { externalId: string; url: string | null } | null = null;
  if (opts.provider && opts.provider.adapter.capabilities().paymentLink) {
    if (!(opts.paymentsEnabled ?? getEnv().PAYMENTS_ENABLED)) {
      throw new AppError('CONFLICT', { message: 'Online payments are not switched on.' });
    }
    try {
      link = await opts.provider.adapter.createPaymentRequest(opts.provider.ctx, {
        amountMinor: first.invoice.totalMinor,
        currency: 'USD',
        idempotencyKey: `invoice-${id}`
      });
    } catch (cause) {
      throw new AppError('PROVIDER_ERROR', { cause });
    }
  }

  return withTenant(
    ctx,
    async (tx) => {
      const [locked] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, id))
        .for('update')
        .limit(1);
      if (!locked || locked.status !== 'draft') throw new AppError('CONFLICT');
      await assertTaxAcknowledged(tx, locked.taxMinor);
      const number = await nextDocNumber(tx, 'invoice');
      const [row] = await tx
        .update(invoices)
        .set({
          status: 'sent',
          number,
          issuedAt: now.toISOString(),
          connectionId: opts.provider?.ctx.connectionId ?? null,
          providerExternalId: link?.externalId ?? null,
          paymentUrl: link?.url ?? null,
          updatedAt: sql`now()`
        })
        .where(eq(invoices.id, id))
        .returning();
      await postIssued(tx, row!, now.toISOString());
      if (row!.scheduleMilestoneId) {
        await tx
          .update(scheduleMilestones)
          .set({ status: 'invoiced' })
          .where(
            and(
              eq(scheduleMilestones.id, row!.scheduleMilestoneId),
              eq(scheduleMilestones.status, 'due')
            )
          );
        await emitEvent(tx, {
          name: 'schedule.milestone_invoiced',
          tenantId: row!.tenantId,
          actor: actorOf(ctx),
          payload: { milestoneId: row!.scheduleMilestoneId, invoiceId: row!.id }
        });
      }
      await audit(tx, { action: 'invoice.issue', entity: 'invoice', entityId: id });
      await emitEvent(tx, {
        name: 'invoice.issued',
        tenantId: row!.tenantId,
        actor: actorOf(ctx),
        payload: { invoiceId: id }
      });
      return loadInvoice(tx, id);
    },
    { db: opts.db }
  );
}

/** Net money still held: succeeded payments less succeeded refunds. */
export async function netHeldMinor(tx: Tx, invoiceId: string) {
  const [p] = await tx
    .select({ n: sql<string>`coalesce(sum(${payments.amountMinor}), 0)` })
    .from(payments)
    .where(and(eq(payments.invoiceId, invoiceId), eq(payments.status, 'succeeded')));
  const [r] = await tx
    .select({ n: sql<string>`coalesce(sum(${refunds.amountMinor}), 0)` })
    .from(refunds)
    .where(and(eq(refunds.invoiceId, invoiceId), eq(refunds.status, 'succeeded')));
  const paid = Number(p?.n ?? 0);
  return { paid, refunded: Number(r?.n ?? 0), net: paid - Number(r?.n ?? 0) };
}

/** Human-only. Refused while any money is held, unless it was all refunded (SPEC-3-05-A10). */
export async function voidInvoice(ctx: TenantContextInput, id: string, opts: Deps = {}) {
  assertOwnerSession(ctx);
  const now = opts.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, id))
        .for('update')
        .limit(1);
      if (!inv) throw new AppError('NOT_FOUND');
      if (inv.status === 'void') return loadInvoice(tx, id);
      const held = await netHeldMinor(tx, id);
      if (held.net > 0) {
        throw new AppError('CONFLICT', {
          message: 'This invoice has payments. Refund them first, then void it.'
        });
      }
      const [row] = await tx
        .update(invoices)
        .set({ status: 'void', voidedAt: now.toISOString(), updatedAt: sql`now()` })
        .where(eq(invoices.id, id))
        .returning();
      if (inv.status !== 'draft') await postVoid(tx, row!, held.paid, now.toISOString());
      await tx
        .update(invoiceLinks)
        .set({ revokedAt: sql`now()` })
        .where(and(eq(invoiceLinks.invoiceId, id), isNull(invoiceLinks.revokedAt)));
      if (row!.scheduleMilestoneId) {
        await tx
          .update(scheduleMilestones)
          .set({ status: 'due', invoiceId: null })
          .where(eq(scheduleMilestones.id, row!.scheduleMilestoneId));
      }
      await audit(tx, {
        action: 'invoice.void',
        entity: 'invoice',
        entityId: id,
        before: { status: inv.status }
      });
      await emitEvent(tx, {
        name: 'invoice.voided',
        tenantId: row!.tenantId,
        actor: actorOf(ctx),
        payload: { invoiceId: id }
      });
      return loadInvoice(tx, id);
    },
    { db: opts.db }
  );
}
