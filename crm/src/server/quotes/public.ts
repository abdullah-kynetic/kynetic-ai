import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { contacts, quoteAcceptances, quoteLines, quotes, quoteViews, tenants } from '../db/schema';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { withSystem, withTenant } from '../tenancy';
import { convertAcceptedQuote } from '../invoices/from-quote';
import { dateInZone } from './dates';
import { hashIp, hashLinkToken } from './links';

// SPEC-3-04 sections 4 and 5. The public pages carry no session: a hashed token resolves to one quote
// through a SECURITY DEFINER function, and everything after that runs for that one quote only.

type Deps = { db?: Db; now?: Date };

export async function resolveQuoteToken(token: string, deps: Deps = {}) {
  if (!token || token.length > 200) return null;
  const rows = (await withSystem(
    (tx) =>
      tx.execute(
        sql`select * from public_resolve_quote_link(${hashLinkToken(token)}, ${(deps.now ?? new Date()).toISOString()}::timestamptz)`
      ),
    { db: deps.db }
  )) as unknown as { tenant_id: string; quote_id: string; link_id: string }[];
  const r = rows[0];
  return r ? { tenantId: r.tenant_id, quoteId: r.quote_id, linkId: r.link_id } : null;
}

export type PublicQuoteState = 'open' | 'accepted' | 'declined' | 'expired' | 'void';

export type PublicQuote = {
  state: PublicQuoteState;
  business: string;
  number: string;
  title: string;
  customerFirstName: string | null;
  currency: 'USD';
  lines: {
    description: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    optional: boolean;
  }[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  taxLabel: string | null;
  validUntil: string | null;
  termsText: string | null;
  acceptedAt: string | null;
};

async function stateOf(
  tx: Tx,
  q: typeof quotes.$inferSelect,
  now: Date
): Promise<PublicQuoteState> {
  if (q.status === 'void') return 'void';
  if (q.status === 'accepted') return 'accepted';
  if (q.status === 'declined') return 'declined';
  if (q.status === 'expired') return 'expired';
  if (q.validUntil) {
    const [t] = await tx.select({ tz: tenants.timezone }).from(tenants).limit(1);
    if (q.validUntil < dateInZone(now, t?.tz ?? 'UTC')) return 'expired';
  }
  return 'open';
}

/**
 * Opens the public quote and records the view. Returns only customer-safe fields: no ids, no creator,
 * no internal notes. A draft is not visible (its link is not live until the send succeeds).
 */
export async function getPublicQuote(
  token: string,
  opts: Deps & { ip?: string } = {}
): Promise<PublicQuote | null> {
  const r = await resolveQuoteToken(token, opts);
  if (!r) return null;
  const now = opts.now ?? new Date();
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [q] = await tx.select().from(quotes).where(eq(quotes.id, r.quoteId)).limit(1);
      if (!q || q.status === 'draft') return null;
      const lines = await tx
        .select()
        .from(quoteLines)
        .where(eq(quoteLines.quoteId, q.id))
        .orderBy(quoteLines.position);
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const [contact] = q.contactId
        ? await tx
            .select({ firstName: contacts.firstName })
            .from(contacts)
            .where(eq(contacts.id, q.contactId))
            .limit(1)
        : [];
      await tx.insert(quoteViews).values({
        tenantId: q.tenantId,
        quoteId: q.id,
        ipHash: opts.ip ? hashIp(opts.ip) : null
      });
      if (q.status === 'sent') {
        await tx.update(quotes).set({ status: 'viewed' }).where(eq(quotes.id, q.id));
        await emitEvent(tx, {
          name: 'quote.viewed',
          tenantId: q.tenantId,
          actor: { type: 'system' },
          payload: { quoteId: q.id }
        });
      }
      return {
        state: await stateOf(tx, q, now),
        business: tenant?.name ?? '',
        number: q.number,
        title: q.title,
        customerFirstName: contact?.firstName || null,
        currency: 'USD' as const,
        lines: lines.map((l) => ({
          description: l.description,
          quantity: l.quantity,
          unitPriceMinor: l.unitPriceMinor,
          lineTotalMinor: l.lineTotalMinor,
          optional: l.optional
        })),
        subtotalMinor: q.subtotalMinor,
        taxMinor: q.taxMinor,
        totalMinor: q.totalMinor,
        taxLabel: q.taxLabel,
        validUntil: q.validUntil,
        termsText: q.termsText,
        acceptedAt: q.acceptedAt
      };
    },
    { db: opts.db }
  );
}

export const acceptInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.email().max(254).nullish(),
  agree: z.literal(true)
});

export type AcceptResult =
  | { status: 'accepted' | 'already_accepted'; acceptedAt: string; totalMinor: number }
  | { status: 'expired' | 'void' | 'declined' | 'not_open' };

/** Records the acceptance once, with the evidence the spec asks for. A second accept returns the first. */
export async function acceptPublicQuote(
  token: string,
  input: z.input<typeof acceptInputSchema>,
  opts: Deps & { ip?: string; userAgent?: string } = {}
): Promise<AcceptResult> {
  const body = acceptInputSchema.parse(input);
  const r = await resolveQuoteToken(token, opts);
  if (!r) throw new AppError('NOT_FOUND');
  const now = opts.now ?? new Date();
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [q] = await tx
        .select()
        .from(quotes)
        .where(eq(quotes.id, r.quoteId))
        .for('update')
        .limit(1);
      if (!q || q.status === 'draft') throw new AppError('NOT_FOUND');
      const [first] = await tx
        .select()
        .from(quoteAcceptances)
        .where(eq(quoteAcceptances.quoteId, q.id))
        .limit(1);
      if (first) {
        return {
          status: 'already_accepted' as const,
          acceptedAt: first.acceptedAt,
          totalMinor: first.totalMinorAtAccept
        };
      }
      if (q.status === 'void') return { status: 'void' as const };
      if (q.status === 'declined') return { status: 'declined' as const };
      const state = await stateOf(tx, q, now);
      if (state === 'expired') return { status: 'expired' as const };
      if (q.status !== 'sent' && q.status !== 'viewed') return { status: 'not_open' as const };
      if (!q.termsHash) throw new AppError('CONFLICT');
      const ip =
        opts.ip && z.union([z.ipv4(), z.ipv6()]).safeParse(opts.ip).success ? opts.ip : null;
      const [acc] = await tx
        .insert(quoteAcceptances)
        .values({
          tenantId: q.tenantId,
          quoteId: q.id,
          acceptedName: body.name,
          acceptedEmail: body.email ?? null,
          ip,
          userAgent: opts.userAgent?.slice(0, 400) ?? null,
          termsHash: q.termsHash,
          totalMinorAtAccept: q.totalMinor,
          acceptedAt: now.toISOString()
        })
        .returning();
      await tx
        .update(quotes)
        .set({ status: 'accepted', acceptedAt: now.toISOString(), updatedAt: sql`now()` })
        .where(eq(quotes.id, q.id));
      await audit(tx, { action: 'quote.accept', entity: 'quote', entityId: q.id });
      await emitEvent(tx, {
        name: 'quote.accepted',
        tenantId: q.tenantId,
        actor: { type: 'system' },
        payload: { quoteId: q.id }
      });
      await convertAcceptedQuote(tx, q.id, { onAccept: true });
      return {
        status: 'accepted' as const,
        acceptedAt: acc!.acceptedAt,
        totalMinor: q.totalMinor
      };
    },
    { db: opts.db }
  );
}

export async function declinePublicQuote(
  token: string,
  input: { reason?: string },
  opts: Deps = {}
): Promise<{ status: 'declined' | 'not_open' }> {
  const r = await resolveQuoteToken(token, opts);
  if (!r) throw new AppError('NOT_FOUND');
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [q] = await tx
        .select()
        .from(quotes)
        .where(eq(quotes.id, r.quoteId))
        .for('update')
        .limit(1);
      if (!q || q.status === 'draft') throw new AppError('NOT_FOUND');
      if (q.status !== 'sent' && q.status !== 'viewed') return { status: 'not_open' as const };
      await tx
        .update(quotes)
        .set({ status: 'declined', updatedAt: sql`now()` })
        .where(eq(quotes.id, q.id));
      await audit(tx, {
        action: 'quote.decline',
        entity: 'quote',
        entityId: q.id,
        after: { reason: input.reason?.slice(0, 500) ?? null }
      });
      await emitEvent(tx, {
        name: 'quote.declined',
        tenantId: q.tenantId,
        actor: { type: 'system' },
        payload: { quoteId: q.id }
      });
      return { status: 'declined' as const };
    },
    { db: opts.db }
  );
}
