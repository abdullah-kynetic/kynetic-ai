import { and, eq, gte, lt, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import {
  ledgerEntries,
  ledgerTransactions,
  processorBalanceTxns,
  reconciliationLines,
  reconciliationRuns
} from '../db/schema';

// SPEC-3-07 section 6. Compares the ledger's processor_cash movement per transaction with the processor's
// own signed net, keyed by the balance transaction id kept in ledger_transactions.memo.
export type ReconLineState =
  | 'matched'
  | 'missing_in_ledger'
  | 'missing_at_processor'
  | 'amount_differs';
export type ReconLine = {
  externalId: string;
  state: ReconLineState;
  ledgerTransactionId?: string;
  ledgerMinor?: number;
  processorMinor?: number;
};

export function compareLedgerToProcessor(
  ledger: { id: string; memo: string; netMinor: number }[],
  processor: { externalId: string; netMinor: number }[]
): ReconLine[] {
  const byMemo = new Map(ledger.map((l) => [l.memo, l]));
  const seen = new Set<string>();
  const out: ReconLine[] = [];
  for (const p of processor) {
    seen.add(p.externalId);
    const l = byMemo.get(p.externalId);
    if (!l)
      out.push({
        externalId: p.externalId,
        state: 'missing_in_ledger',
        processorMinor: p.netMinor
      });
    else if (l.netMinor !== p.netMinor)
      out.push({
        externalId: p.externalId,
        state: 'amount_differs',
        ledgerTransactionId: l.id,
        ledgerMinor: l.netMinor,
        processorMinor: p.netMinor
      });
    else
      out.push({
        externalId: p.externalId,
        state: 'matched',
        ledgerTransactionId: l.id,
        ledgerMinor: l.netMinor,
        processorMinor: p.netMinor
      });
  }
  for (const l of ledger) {
    if (!seen.has(l.memo))
      out.push({
        externalId: l.memo,
        state: 'missing_at_processor',
        ledgerTransactionId: l.id,
        ledgerMinor: l.netMinor
      });
  }
  return out;
}

export async function runReconciliation(
  tx: Tx,
  input: {
    tenantId: string;
    connectionId: string;
    periodStart: string;
    periodEnd: string;
  }
): Promise<{
  runId: string;
  status: 'match' | 'mismatch' | 'unverified_only';
  differenceMinor: number;
}> {
  const from = `${input.periodStart}T00:00:00Z`;
  const to = `${input.periodEnd}T00:00:00Z`;

  const proc = await tx
    .select({
      externalId: processorBalanceTxns.externalId,
      netMinor: processorBalanceTxns.netMinor
    })
    .from(processorBalanceTxns)
    .where(
      and(
        eq(processorBalanceTxns.tenantId, input.tenantId),
        eq(processorBalanceTxns.connectionId, input.connectionId),
        gte(processorBalanceTxns.occurredAt, from),
        lt(processorBalanceTxns.occurredAt, to)
      )
    );

  const rows = await tx
    .select({
      id: ledgerTransactions.id,
      memo: ledgerTransactions.memo,
      verified: ledgerTransactions.verified,
      net: sql<string>`coalesce(sum(case when ${ledgerEntries.side} = 'debit' then ${ledgerEntries.amountMinor} else -${ledgerEntries.amountMinor} end), 0)`
    })
    .from(ledgerTransactions)
    .innerJoin(ledgerEntries, eq(ledgerEntries.transactionId, ledgerTransactions.id))
    .where(
      and(
        eq(ledgerTransactions.tenantId, input.tenantId),
        gte(ledgerTransactions.occurredAt, from),
        lt(ledgerTransactions.occurredAt, to),
        eq(ledgerEntries.account, 'processor_cash')
      )
    )
    .groupBy(ledgerTransactions.id, ledgerTransactions.memo, ledgerTransactions.verified);

  const verifiedRows = rows.filter((r) => r.verified && r.memo);
  const ledger = verifiedRows.map((r) => ({
    id: r.id,
    memo: r.memo!,
    netMinor: Number(r.net)
  }));
  const lines = compareLedgerToProcessor(ledger, proc);
  const ledgerTotal = ledger.reduce((a, b) => a + b.netMinor, 0);
  const processorTotal = proc.reduce((a, b) => a + b.netMinor, 0);
  const difference = ledgerTotal - processorTotal;
  // A tenant with only unverified (Manual) money and nothing from a processor is never "match".
  const onlyManual = proc.length === 0 && rows.length > 0 && verifiedRows.length === 0;
  const clean = lines.every((l) => l.state === 'matched') && difference === 0;
  const status = onlyManual ? 'unverified_only' : clean ? 'match' : 'mismatch';

  const [run] = await tx
    .insert(reconciliationRuns)
    .values({
      tenantId: input.tenantId,
      connectionId: input.connectionId,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      ledgerTotalMinor: ledgerTotal,
      processorTotalMinor: processorTotal,
      differenceMinor: difference,
      status
    })
    .returning({ id: reconciliationRuns.id });
  const bad = lines.filter((l) => l.state !== 'matched');
  const toStore = status === 'mismatch' ? bad : [];
  if (toStore.length > 0) {
    await tx.insert(reconciliationLines).values(
      toStore.map((l) => ({
        tenantId: input.tenantId,
        runId: run!.id,
        processorExternalId: l.externalId,
        ledgerTransactionId: l.ledgerTransactionId ?? null,
        state: l.state
      }))
    );
  }
  return { runId: run!.id, status, differenceMinor: difference };
}
