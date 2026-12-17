import { and, asc, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { quoteLines, quoteLinks, quotes } from '../db/schema';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { newLinkToken } from './links';
import { nextDocNumber } from './numbering';
import { computeTotals, lineInputSchema } from './totals';

// SPEC-3-04. A quote is built from line items, sent by a human click, viewed and accepted by the
// customer through a hashed link, and then converted by a person (or by the tenant's auto-convert
// setting, default off). Nothing here sends a message: see `send.ts`.

export const QUOTE_STATUSES = [
  'draft',
  'sent',
  'viewed',
  'accepted',
  'declined',
  'expired',
  'void'
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export const quoteInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  contactId: z.uuid().nullish(),
  dealId: z.uuid().nullish(),
  taxRateBps: z.number().int().min(0).max(2500).default(0),
  taxLabel: z.string().trim().max(60).nullish(),
  validUntil: z.iso.date().nullish(),
  termsText: z.string().max(20000).nullish(),
  lines: z.array(lineInputSchema).max(200)
});
export type QuoteInput = z.input<typeof quoteInputSchema>;

type Deps = { db?: Db; now?: Date };
const actorOf = (ctx: TenantContextInput) =>
  ctx.role === 'system' ? { type: 'system' as const } : { type: 'user' as const, id: ctx.userId };

export async function loadQuote(tx: Tx, id: string) {
  const [quote] = await tx
    .select()
    .from(quotes)
    .where(and(eq(quotes.id, id), isNull(quotes.deletedAt)))
    .limit(1);
  if (!quote) throw new AppError('NOT_FOUND');
  const lines = await tx
    .select()
    .from(quoteLines)
    .where(eq(quoteLines.quoteId, id))
    .orderBy(asc(quoteLines.position));
  return { quote, lines };
}
export type QuoteDetail = Awaited<ReturnType<typeof loadQuote>>;

async function writeLines(tx: Tx, quoteId: string, computed: ReturnType<typeof computeTotals>) {
  await tx.delete(quoteLines).where(eq(quoteLines.quoteId, quoteId));
  if (computed.lines.length === 0) return;
  await tx.insert(quoteLines).values(
    computed.lines.map((l) => ({
      tenantId: sql`app_tenant_id()` as unknown as string,
      quoteId,
      position: l.position,
      description: l.description,
      quantity: l.quantity,
      unitPriceMinor: l.unitPriceMinor,
      lineTotalMinor: l.lineTotalMinor,
      taxable: l.taxable,
      optional: l.optional
    }))
  );
}

export async function createQuote(
  ctx: TenantContextInput,
  input: QuoteInput,
  deps: Deps & { parentQuoteId?: string; revision?: number } = {}
): Promise<QuoteDetail> {
  const parsed = quoteInputSchema.parse(input);
  const totals = computeTotals(parsed.lines, parsed.taxRateBps);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      const number = await nextDocNumber(tx, 'quote');
      const [row] = await tx
        .insert(quotes)
        .values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          number,
          contactId: parsed.contactId ?? null,
          dealId: parsed.dealId ?? null,
          parentQuoteId: deps.parentQuoteId ?? null,
          revision: deps.revision ?? 1,
          title: parsed.title,
          taxRateBps: parsed.taxRateBps,
          taxLabel: parsed.taxLabel ?? null,
          validUntil: parsed.validUntil ?? null,
          termsText: parsed.termsText ?? null,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          createdBy: ctx.userId ?? null
        })
        .returning();
      await writeLines(tx, row!.id, totals);
      await audit(tx, { action: 'quote.create', entity: 'quote', entityId: row!.id });
      await emitEvent(tx, {
        name: 'quote.drafted',
        tenantId: row!.tenantId,
        actor: actorOf(ctx),
        payload: { quoteId: row!.id }
      });
      return loadQuote(tx, row!.id);
    },
    { db: deps.db }
  );
}

/** Drafts only. A sent quote is void-and-reissued (SPEC-3-04 section 5); the database also refuses. */
export async function updateQuote(
  ctx: TenantContextInput,
  id: string,
  patch: Partial<QuoteInput>,
  deps: Deps = {}
): Promise<QuoteDetail> {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      const current = await loadQuote(tx, id);
      if (current.quote.status !== 'draft') {
        throw new AppError('CONFLICT', {
          message: 'A sent quote cannot be edited. Void it and issue a new one.'
        });
      }
      const merged = quoteInputSchema.parse({
        title: patch.title ?? current.quote.title,
        contactId: patch.contactId === undefined ? current.quote.contactId : patch.contactId,
        dealId: patch.dealId === undefined ? current.quote.dealId : patch.dealId,
        taxRateBps: patch.taxRateBps ?? current.quote.taxRateBps,
        taxLabel: patch.taxLabel === undefined ? current.quote.taxLabel : patch.taxLabel,
        validUntil: patch.validUntil === undefined ? current.quote.validUntil : patch.validUntil,
        termsText: patch.termsText === undefined ? current.quote.termsText : patch.termsText,
        lines:
          patch.lines ??
          current.lines.map((l) => ({
            description: l.description,
            quantity: l.quantity,
            unitPriceMinor: l.unitPriceMinor,
            taxable: l.taxable,
            optional: l.optional
          }))
      });
      const totals = computeTotals(merged.lines, merged.taxRateBps);
      await writeLines(tx, id, totals);
      await tx
        .update(quotes)
        .set({
          title: merged.title,
          contactId: merged.contactId ?? null,
          dealId: merged.dealId ?? null,
          taxRateBps: merged.taxRateBps,
          taxLabel: merged.taxLabel ?? null,
          validUntil: merged.validUntil ?? null,
          termsText: merged.termsText ?? null,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          updatedAt: sql`now()`
        })
        .where(eq(quotes.id, id));
      await audit(tx, { action: 'quote.update', entity: 'quote', entityId: id });
      return loadQuote(tx, id);
    },
    { db: deps.db }
  );
}

export async function getQuote(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      return loadQuote(tx, id);
    },
    { db: deps.db }
  );
}

export async function listQuotes(
  ctx: TenantContextInput,
  filter: { status?: QuoteStatus; limit?: number } = {},
  deps: Deps = {}
) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      return tx
        .select()
        .from(quotes)
        .where(
          and(
            isNull(quotes.deletedAt),
            filter.status ? eq(quotes.status, filter.status) : undefined
          )
        )
        .orderBy(desc(quotes.createdAt))
        .limit(Math.min(filter.limit ?? 50, 200));
    },
    { db: deps.db }
  );
}

async function revokeLinks(tx: Tx, quoteId: string) {
  await tx
    .update(quoteLinks)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(quoteLinks.quoteId, quoteId), isNull(quoteLinks.revokedAt)));
}

/** Void a draft or sent quote. An accepted quote cannot be voided: it is a record of agreement. */
export async function voidQuote(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      const { quote } = await loadQuote(tx, id);
      if (!['draft', 'sent', 'viewed'].includes(quote.status)) {
        throw new AppError('CONFLICT', { message: `A ${quote.status} quote cannot be voided.` });
      }
      await tx
        .update(quotes)
        .set({ status: 'void', updatedAt: sql`now()` })
        .where(eq(quotes.id, id));
      // The link stays resolvable so the customer page can say "no longer available" (410).
      await audit(tx, {
        action: 'quote.void',
        entity: 'quote',
        entityId: id,
        before: { status: quote.status }
      });
      return loadQuote(tx, id);
    },
    { db: deps.db }
  );
}

/** Void the sent quote and open a new draft copy at revision + 1 (SPEC-3-04-A7). */
export async function reissueQuote(ctx: TenantContextInput, id: string, deps: Deps = {}) {
  const old = await voidQuoteIfOpen(ctx, id, deps);
  return createQuote(
    ctx,
    {
      title: old.quote.title,
      contactId: old.quote.contactId,
      dealId: old.quote.dealId,
      taxRateBps: old.quote.taxRateBps,
      taxLabel: old.quote.taxLabel,
      validUntil: old.quote.validUntil,
      termsText: old.quote.termsText,
      lines: old.lines.map((l) => ({
        description: l.description,
        quantity: l.quantity,
        unitPriceMinor: l.unitPriceMinor,
        taxable: l.taxable,
        optional: l.optional
      }))
    },
    { ...deps, parentQuoteId: id, revision: old.quote.revision + 1 }
  );
}

async function voidQuoteIfOpen(ctx: TenantContextInput, id: string, deps: Deps) {
  const current = await getQuote(ctx, id, deps);
  if (current.quote.status === 'void') return current;
  return voidQuote(ctx, id, deps);
}

/** Owner extends or sets the date after a send. The only field a sent quote still accepts. */
export async function extendQuote(
  ctx: TenantContextInput,
  id: string,
  validUntil: string,
  deps: Deps = {}
) {
  z.iso.date().parse(validUntil);
  return withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      const { quote } = await loadQuote(tx, id);
      if (quote.status === 'void' || quote.status === 'accepted') {
        throw new AppError('CONFLICT');
      }
      await tx
        .update(quotes)
        .set({
          validUntil,
          status: quote.status === 'expired' ? 'sent' : quote.status,
          updatedAt: sql`now()`
        })
        .where(eq(quotes.id, id));
      await audit(tx, {
        action: 'quote.extend',
        entity: 'quote',
        entityId: id,
        after: { validUntil }
      });
      return loadQuote(tx, id);
    },
    { db: deps.db }
  );
}

/** Creates a fresh link row for a draft (used by send) and returns the plain token once. */
export async function createQuoteLink(tx: Tx, quote: typeof quotes.$inferSelect, now: Date) {
  const { token, tokenHash } = newLinkToken();
  // The link outlives the quote's date by 30 days so the customer sees "this quote expired on DATE"
  // instead of a dead link (SPEC-3-04 section 10). The quote's own `valid_until` decides acceptance.
  const days30 = now.getTime() + 30 * 86_400_000;
  const dateEnd = quote.validUntil
    ? Date.parse(`${quote.validUntil}T23:59:59Z`) + 30 * 86_400_000
    : 0;
  const expires = new Date(Math.max(days30, dateEnd));
  await tx.insert(quoteLinks).values({
    tenantId: sql`app_tenant_id()` as unknown as string,
    quoteId: quote.id,
    tokenHash,
    expiresAt: expires.toISOString()
  });
  return { token, tokenHash };
}

export { revokeLinks as revokeQuoteLinks };

/**
 * Daily job body (queue `quote.expire`): marks sent or viewed quotes past `valid_until` as expired.
 * `valid_until` is the end of that date; the caller passes "today" in the tenant's timezone.
 */
export async function expireQuotes(
  tenantId: string,
  today: string,
  deps: Deps = {}
): Promise<number> {
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const rows = await tx
        .update(quotes)
        .set({ status: 'expired', updatedAt: sql`now()` })
        .where(and(inArray(quotes.status, ['sent', 'viewed']), lt(quotes.validUntil, today)))
        .returning({ id: quotes.id, tenantId: quotes.tenantId });
      for (const r of rows) {
        await emitEvent(tx, {
          name: 'quote.expired',
          tenantId: r.tenantId,
          actor: { type: 'system' },
          payload: { quoteId: r.id }
        });
      }
      return rows.length;
    },
    { db: deps.db }
  );
}
