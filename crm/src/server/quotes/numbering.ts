import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

const PREFIX = { quote: 'Q-', invoice: 'INV-' } as const;

/**
 * Gapless per-tenant document numbers. The upsert locks the counter row, so parallel callers queue and
 * a rolled back transaction hands its number back (SPEC-3-05-A7). Call inside the creating transaction.
 */
export async function nextDocNumber(tx: Tx, kind: 'quote' | 'invoice'): Promise<string> {
  const rows = (await tx.execute(sql`
    insert into doc_counters (tenant_id, kind, last_value)
    values (app_tenant_id(), ${kind}, 1)
    on conflict (tenant_id, kind) do update set last_value = doc_counters.last_value + 1
    returning last_value`)) as unknown as { last_value: number }[];
  return `${PREFIX[kind]}${String(rows[0]!.last_value).padStart(4, '0')}`;
}
