import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { ledgerEntries, ledgerTransactions } from '../db/schema';
import { ValidationError } from '../errors';

const invalid = (message: string) => new ValidationError({ _: [message] });

// SPEC-3-07. The only writer of ledger rows. Rows are never updated or deleted (the database refuses);
// a correction is a new reversing transaction. Integer minor units, USD only in v1.
export const LEDGER_ACCOUNTS = [
  'receivable',
  'revenue',
  'processor_cash',
  'manual_cash',
  'customer_deposits',
  'processing_fees',
  'refunds',
  'disputes',
  'write_offs',
  'tax_collected',
  'usage_rebill_revenue'
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];
export type LedgerKind =
  | 'payment'
  | 'refund'
  | 'fee'
  | 'dispute'
  | 'invoice'
  | 'void'
  | 'writeoff'
  | 'adjustment'
  | 'rebill';

export type LedgerLeg = {
  account: LedgerAccount;
  side: 'debit' | 'credit';
  amountMinor: number;
  currency?: string;
};

export type PostTransactionInput = {
  tenantId: string;
  counterpartyTenantId?: string | null;
  kind: LedgerKind;
  sourceType: string;
  sourceId?: string | null;
  /** Deterministic, for example `inv:<stripe invoice id>:paid`. A repeat returns the first transaction. */
  idempotencyKey: string;
  occurredAt: string;
  verified: boolean;
  /** No PII. The reconciliation job matches this to the processor's balance transaction id. */
  memo?: string | null;
  reversesTransactionId?: string | null;
  entries: LedgerLeg[];
};

export function assertBalanced(entries: LedgerLeg[]): void {
  if (entries.length < 2) throw invalid('A ledger transaction needs at least two entries');
  let debit = 0;
  let credit = 0;
  for (const e of entries) {
    if ((e.currency ?? 'USD') !== 'USD') throw invalid('Only USD is accepted');
    if (!Number.isSafeInteger(e.amountMinor) || e.amountMinor <= 0) {
      throw invalid('Ledger amounts are positive whole minor units');
    }
    if (e.side === 'debit') debit += e.amountMinor;
    else credit += e.amountMinor;
  }
  if (debit !== credit) throw invalid(`Unbalanced ledger transaction (${debit} vs ${credit})`);
}

/** Posts one balanced transaction inside the caller's transaction. Safe to repeat with the same key. */
export async function postTransaction(
  tx: Tx,
  input: PostTransactionInput
): Promise<{ id: string; created: boolean }> {
  assertBalanced(input.entries);
  const inserted = await tx
    .insert(ledgerTransactions)
    .values({
      tenantId: input.tenantId,
      counterpartyTenantId: input.counterpartyTenantId ?? null,
      kind: input.kind,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      idempotencyKey: input.idempotencyKey,
      occurredAt: input.occurredAt,
      verified: input.verified,
      memo: input.memo ?? null,
      reversesTransactionId: input.reversesTransactionId ?? null
    })
    .onConflictDoNothing()
    .returning({ id: ledgerTransactions.id });
  if (inserted[0]) {
    await tx.insert(ledgerEntries).values(
      input.entries.map((e) => ({
        tenantId: input.tenantId,
        transactionId: inserted[0]!.id,
        account: e.account,
        side: e.side,
        amountMinor: e.amountMinor,
        currency: 'USD'
      }))
    );
    return { id: inserted[0].id, created: true };
  }
  const [existing] = await tx
    .select({ id: ledgerTransactions.id })
    .from(ledgerTransactions)
    .where(
      and(
        eq(ledgerTransactions.tenantId, input.tenantId),
        eq(ledgerTransactions.idempotencyKey, input.idempotencyKey)
      )
    )
    .limit(1);
  if (!existing) throw new Error('ledger idempotency conflict without a stored transaction');
  return { id: existing.id, created: false };
}

/** Debit minus credit per account for a period, from entries only (any balance can be rebuilt). */
export async function ledgerSummary(
  tx: Tx,
  tenantId: string,
  period: { from: string; to: string }
): Promise<Record<string, number>> {
  const rows = await tx
    .select({
      account: ledgerEntries.account,
      net: sql<string>`coalesce(sum(case when ${ledgerEntries.side} = 'debit' then ${ledgerEntries.amountMinor} else -${ledgerEntries.amountMinor} end), 0)`
    })
    .from(ledgerEntries)
    .where(
      and(
        eq(ledgerEntries.tenantId, tenantId),
        gte(ledgerEntries.recordedAt, period.from),
        lt(ledgerEntries.recordedAt, period.to)
      )
    )
    .groupBy(ledgerEntries.account);
  return Object.fromEntries(rows.map((r) => [r.account, Number(r.net)]));
}

export function reverseLegs(legs: LedgerLeg[]): LedgerLeg[] {
  return legs.map((l) => ({
    ...l,
    side: l.side === 'debit' ? 'credit' : 'debit'
  }));
}
