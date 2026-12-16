import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { contacts, invoiceLines, invoices, invoiceViews, tenants } from '../db/schema';
import { emitEvent } from '../events';
import { hashIp, hashLinkToken } from '../quotes/links';
import { withSystem, withTenant } from '../tenancy';

// SPEC-3-05 sections 4 and 5. No session: a hashed token resolves to one invoice. A suspended tenant's
// invoice pages still work and still show the pay button (a customer must not be blocked by Kynetic's
// own billing dispute with the client).

type Deps = { db?: Db; now?: Date };

export async function resolveInvoiceToken(token: string, deps: Deps = {}) {
  if (!token || token.length > 200) return null;
  const rows = (await withSystem(
    (tx) =>
      tx.execute(
        sql`select * from public_resolve_invoice_link(${hashLinkToken(token)}, ${(deps.now ?? new Date()).toISOString()}::timestamptz)`
      ),
    { db: deps.db }
  )) as unknown as { tenant_id: string; invoice_id: string; link_id: string }[];
  const r = rows[0];
  return r ? { tenantId: r.tenant_id, invoiceId: r.invoice_id, linkId: r.link_id } : null;
}

export type PublicInvoice = {
  state: 'open' | 'partially_paid' | 'paid' | 'void';
  business: string;
  number: string;
  customerFirstName: string | null;
  kind: string;
  currency: 'USD';
  lines: {
    description: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
  }[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  balanceMinor: number;
  dueOn: string | null;
  /** The processor's hosted payment page, or null: then the page shows "Pay your contractor directly". */
  paymentUrl: string | null;
  payDirectly: boolean;
  termsText: string | null;
  paidAt: string | null;
};

const stateOf = (status: string): PublicInvoice['state'] =>
  status === 'paid'
    ? 'paid'
    : status === 'void'
      ? 'void'
      : status === 'partially_paid'
        ? 'partially_paid'
        : 'open';

export async function getPublicInvoice(
  token: string,
  opts: Deps & { ip?: string } = {}
): Promise<PublicInvoice | null> {
  const r = await resolveInvoiceToken(token, opts);
  if (!r) return null;
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, r.invoiceId)).limit(1);
      if (!inv || inv.status === 'draft') return null;
      const lines = await tx
        .select()
        .from(invoiceLines)
        .where(eq(invoiceLines.invoiceId, inv.id))
        .orderBy(asc(invoiceLines.position));
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const [contact] = inv.contactId
        ? await tx
            .select({ firstName: contacts.firstName })
            .from(contacts)
            .where(eq(contacts.id, inv.contactId))
            .limit(1)
        : [];
      await tx.insert(invoiceViews).values({
        tenantId: inv.tenantId,
        invoiceId: inv.id,
        ipHash: opts.ip ? hashIp(opts.ip) : null
      });
      if (inv.status === 'sent') {
        await tx.update(invoices).set({ status: 'viewed' }).where(eq(invoices.id, inv.id));
        await emitEvent(tx, {
          name: 'invoice.viewed',
          tenantId: inv.tenantId,
          actor: { type: 'system' },
          payload: { invoiceId: inv.id }
        });
      }
      const balance = Math.max(inv.totalMinor - inv.amountPaidMinor, 0);
      const payable = inv.status !== 'void' && inv.status !== 'paid';
      return {
        state: stateOf(inv.status),
        business: tenant?.name ?? '',
        number: inv.number ?? '',
        customerFirstName: contact?.firstName || null,
        kind: inv.kind,
        currency: 'USD' as const,
        lines: lines.map((l) => ({
          description: l.description,
          quantity: l.quantity,
          unitPriceMinor: l.unitPriceMinor,
          lineTotalMinor: l.lineTotalMinor
        })),
        subtotalMinor: inv.subtotalMinor,
        taxMinor: inv.taxMinor,
        totalMinor: inv.totalMinor,
        amountPaidMinor: inv.amountPaidMinor,
        balanceMinor: balance,
        dueOn: inv.dueOn,
        paymentUrl: payable ? inv.paymentUrl : null,
        payDirectly: payable && !inv.paymentUrl,
        termsText: inv.termsText,
        paidAt: inv.paidAt
      };
    },
    { db: opts.db }
  );
}

/**
 * The page the processor sends the customer back to (`/i/[token]?return=1`). It only reads the invoice;
 * the redirect itself proves nothing and never changes state (SPEC-3-05-A3). Only a verified event does.
 */
export async function checkInvoiceReturn(token: string, deps: Deps = {}) {
  const r = await resolveInvoiceToken(token, deps);
  if (!r) return null;
  return withTenant(
    { tenantId: r.tenantId, role: 'system' },
    async (tx) => {
      const [inv] = await tx
        .select({
          status: invoices.status,
          total: invoices.totalMinor,
          paid: invoices.amountPaidMinor
        })
        .from(invoices)
        .where(eq(invoices.id, r.invoiceId))
        .limit(1);
      if (!inv) return null;
      return {
        state:
          inv.status === 'paid'
            ? ('paid' as const)
            : inv.status === 'void'
              ? ('void' as const)
              : ('checking' as const),
        balanceMinor: Math.max(inv.total - inv.paid, 0)
      };
    },
    { db: deps.db }
  );
}
