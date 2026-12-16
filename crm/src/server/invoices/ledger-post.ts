import { and, eq } from 'drizzle-orm';
import { postTransaction, type LedgerLeg } from '../billing/ledger';
import type { Tx } from '../db/client';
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

export function postRefundEntries(tx: Tx, inv: Invoice, pay: Payment, ref: Refund, at: string) {
  return postTransaction(tx, {
    tenantId: inv.tenantId,
    kind: 'refund',
    sourceType: 'refund',
    sourceId: ref.id,
    idempotencyKey: `refund:${ref.id}`,
    occurredAt: at,
    verified: pay.verified,
    entries: [
      {
        account: inv.kind === 'deposit' ? 'customer_deposits' : 'refunds',
        side: 'debit',
        amountMinor: ref.amountMinor
      },
      {
        account: pay.verified ? 'processor_cash' : 'manual_cash',
        side: 'credit',
        amountMinor: ref.amountMinor
      }
    ]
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
  const legs: LedgerLeg[] = [];
  for (const l of issuedLegs(inv)) {
    if (l.account === 'receivable') continue;
    legs.push({ ...l, side: 'debit' });
  }
  const receivable = inv.totalMinor - paidMinor;
  if (receivable > 0) legs.push({ account: 'receivable', side: 'credit', amountMinor: receivable });
  if (receivable < 0) legs.push({ account: 'receivable', side: 'debit', amountMinor: -receivable });
  if (paidMinor > 0) {
    legs.push({
      account: inv.kind === 'deposit' ? 'customer_deposits' : 'refunds',
      side: 'credit',
      amountMinor: paidMinor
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
