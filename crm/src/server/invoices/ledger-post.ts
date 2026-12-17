import { and, eq } from 'drizzle-orm';
import { postTransaction, type LedgerLeg } from '../billing/ledger';
import type { Tx } from '../db/client';
import { refundTaxShareMinor, taxRefundedMinor } from '../quotes/totals';
import { ledgerTransactions, type invoices, type payments, type refunds } from '../db/schema';

// SPEC-3-07 posting rules for invoices. Every call is idempotent by key, and nothing here edits a row:
// a void or a refund is a new balancing transaction.
type Invoice = typeof invoices.$inferSelect;
type Payment = typeof payments.$inferSelect;
type Refund = typeof refunds.$inferSelect;

export function issuedLegs(
  inv: Pick<Invoice, 'kind' | 'subtotalMinor' | 'taxMinor' | 'totalMinor'>
) {
  const legs: LedgerLeg[] = [{ account: 'receivable', side: 'debit', amountMinor: inv.totalMinor }];
  if (inv.subtotalMinor > 0) {
    legs.push({
      account: inv.kind === 'deposit' ? 'customer_deposits' : 'revenue',
      side: 'credit',
      amountMinor: inv.subtotalMinor
    });
  }
  if (inv.taxMinor > 0) {
    legs.push({ account: 'tax_collected', side: 'credit', amountMinor: inv.taxMinor });
  }
  return legs;
}

export function postIssued(tx: Tx, inv: Invoice, occurredAt: string) {
  return postTransaction(tx, {
    tenantId: inv.tenantId,
    kind: 'invoice',
    sourceType: 'invoice',
    sourceId: inv.id,
    idempotencyKey: `inv:${inv.id}:issued`,
    occurredAt,
    verified: true,
    entries: issuedLegs(inv)
  });
}

export function postPaymentEntries(tx: Tx, inv: Invoice, pay: Payment) {
  return postTransaction(tx, {
    tenantId: inv.tenantId,
    kind: 'payment',
    sourceType: 'payment',
    sourceId: pay.id,
    idempotencyKey: `pay:${pay.id}`,
    occurredAt: pay.receivedAt,
    // Manual money is never shown as verified (SPEC-3-07-A10).
    verified: pay.verified,
    entries: [
      {
        account: pay.verified ? 'processor_cash' : 'manual_cash',
        side: 'debit',
        amountMinor: pay.amountMinor
      },
      { account: 'receivable', side: 'credit', amountMinor: pay.amountMinor }
    ]
  });
}

/**
 * A refund returns the cash and, pro rata, the tax that came with it (SPEC-3-10 section 11). `inv` is
 * the invoice as updated by this refund, so `amountRefundedMinor` already includes it.
 */
export function postRefundEntries(tx: Tx, inv: Invoice, pay: Payment, ref: Refund, at: string) {
  const before = Math.max(0, inv.amountRefundedMinor - ref.amountMinor);
  const tax = refundTaxShareMinor(before, ref.amountMinor, inv.totalMinor, inv.taxMinor);
  const entries: LedgerLeg[] = [];
  if (ref.amountMinor - tax > 0) {
    entries.push({
      account: inv.kind === 'deposit' ? 'customer_deposits' : 'refunds',
      side: 'debit',
      amountMinor: ref.amountMinor - tax
    });
  }
  if (tax > 0) entries.push({ account: 'tax_collected', side: 'debit', amountMinor: tax });
  entries.push({
    account: pay.verified ? 'processor_cash' : 'manual_cash',
    side: 'credit',
    amountMinor: ref.amountMinor
  });
  return postTransaction(tx, {
    tenantId: inv.tenantId,
    kind: 'refund',
    sourceType: 'refund',
    sourceId: ref.id,
    idempotencyKey: `refund:${ref.id}`,
    occurredAt: at,
    verified: pay.verified,
    entries
  });
}

/**
 * Reverses an issued invoice. A void is allowed only when nothing is held net of refunds, so the
 * payments received (`paidMinor`) all went back out as refunds. The reversal clears what is still
 * receivable, and offsets the refunds account for the money already returned.
 */
export async function postVoid(tx: Tx, inv: Invoice, paidMinor: number, at: string) {
  const [issued] = await tx
    .select({ id: ledgerTransactions.id })
    .from(ledgerTransactions)
    .where(
      and(
        eq(ledgerTransactions.tenantId, inv.tenantId),
        eq(ledgerTransactions.idempotencyKey, `inv:${inv.id}:issued`)
      )
    )
    .limit(1);
  if (!issued) return null;
  // Tax already reversed by the refunds is not reversed again (SPEC-3-10).
  const taxBack = taxRefundedMinor(paidMinor, inv.totalMinor, inv.taxMinor);
  const legs: LedgerLeg[] = [];
  for (const l of issuedLegs(inv)) {
    if (l.account === 'receivable') continue;
    const amountMinor = l.account === 'tax_collected' ? l.amountMinor - taxBack : l.amountMinor;
    if (amountMinor > 0) legs.push({ ...l, amountMinor, side: 'debit' });
  }
  const receivable = inv.totalMinor - paidMinor;
  if (receivable > 0) legs.push({ account: 'receivable', side: 'credit', amountMinor: receivable });
  if (receivable < 0) legs.push({ account: 'receivable', side: 'debit', amountMinor: -receivable });
  if (paidMinor - taxBack > 0) {
    legs.push({
      account: inv.kind === 'deposit' ? 'customer_deposits' : 'refunds',
      side: 'credit',
      amountMinor: paidMinor - taxBack
    });
  }
  return postTransaction(tx, {
    tenantId: inv.tenantId,
    kind: 'void',
    sourceType: 'invoice',
    sourceId: inv.id,
    idempotencyKey: `inv:${inv.id}:void`,
    occurredAt: at,
    verified: true,
    reversesTransactionId: issued.id,
    entries: legs
  });
}
