import { and, asc, eq } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { invoices, quoteLines, quotes, tenantModules } from '../db/schema';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { moduleConfig } from './config';
import { draftOnAcceptMilestonesTx } from './schedules';
import { actorOf, createInvoiceDraftTx, loadInvoice } from './service';

// SPEC-3-04 section 6. Conversion makes a DRAFT invoice with the same total as the quote. Nothing is
// issued or sent: a person reviews the draft. Auto-convert is a per-tenant setting, default off.

/** Draft invoice for the accepted quote's counted lines. Same total as the quote (SPEC-3-04-A5). */
export async function convertQuoteTx(
  tx: Tx,
  quoteId: string,
  by: { userId?: string; actor: ReturnType<typeof actorOf> }
) {
  const [quote] = await tx.select().from(quotes).where(eq(quotes.id, quoteId)).limit(1);
  if (!quote) throw new AppError('NOT_FOUND');
  if (quote.status !== 'accepted') {
    throw new AppError('CONFLICT', { message: 'Only an accepted quote can be converted.' });
  }
  const [existing] = await tx
    .select({ id: invoices.id })
    .from(invoices)
    .where(and(eq(invoices.quoteId, quoteId), eq(invoices.kind, 'invoice')))
    .limit(1);
  if (existing) return loadInvoice(tx, existing.id);
  const lines = await tx
    .select()
    .from(quoteLines)
    .where(and(eq(quoteLines.quoteId, quoteId), eq(quoteLines.optional, false)))
    .orderBy(asc(quoteLines.position));
  const detail = await createInvoiceDraftTx(
    tx,
    {
      quoteId,
      contactId: quote.contactId,
      dealId: quote.dealId,
      kind: 'invoice',
      taxRateBps: quote.taxRateBps,
      termsText: quote.termsText,
      lines: lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        taxable: l.taxable
      }))
    },
    by
  );
  await emitEvent(tx, {
    name: 'quote.converted',
    tenantId: quote.tenantId,
    actor: by.actor,
    payload: { quoteId, invoiceId: detail.invoice.id }
  });
  return detail;
}

/** The staff click "Create invoice". */
export async function convertQuote(
  ctx: TenantContextInput,
  quoteId: string,
  deps: { db?: Db } = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      await requireModule(ctx, 'invoices', { tx });
      const detail = await convertQuoteTx(tx, quoteId, { userId: ctx.userId, actor: actorOf(ctx) });
      if (detail.invoice.totalMinor !== (await totalOf(tx, quoteId))) {
        throw new AppError('INTERNAL');
      }
      return detail;
    },
    { db: deps.db }
  );
}

async function totalOf(tx: Tx, quoteId: string) {
  const [q] = await tx
    .select({ t: quotes.totalMinor })
    .from(quotes)
    .where(eq(quotes.id, quoteId))
    .limit(1);
  return q!.t;
}

/**
 * Runs inside the public accept transaction. Only drafts are made, and only when the owner has set
 * things up: the deposit draft for an active schedule's on-accept milestone, or a full invoice draft
 * when `quotes.auto_convert` is on. The invoices module must be on; otherwise this does nothing.
 */
export async function convertAcceptedQuote(tx: Tx, quoteId: string, _opts: { onAccept: true }) {
  const invoicesOn = await invoicesModuleOn(tx);
  if (!invoicesOn) return;
  const drafted = await draftOnAcceptMilestonesTx(tx, quoteId);
  if (drafted > 0) return;
  const cfg = await moduleConfig(tx, 'quotes');
  if (cfg.auto_convert !== false) {
    await convertQuoteTx(tx, quoteId, { actor: { type: 'system' } });
  }
}

async function invoicesModuleOn(tx: Tx): Promise<boolean> {
  const rows = await tx
    .select({ enabled: tenantModules.enabled })
    .from(tenantModules)
    .where(eq(tenantModules.moduleKey, 'invoices'))
    .limit(1);
  return rows[0]?.enabled === true;
}
