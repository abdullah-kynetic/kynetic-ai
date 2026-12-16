import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { postTransaction } from '@/server/billing/ledger';
import { compareLedgerToProcessor, runReconciliation } from '@/server/billing/reconciliation';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const T = IDS.tenantA;
const CONN = '99999999-9999-4999-8999-999999999999';
const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T12:00:00Z`;
const ctx = { tenantId: T, role: 'system' as const };

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
});
afterAll(async () => {
  await db?.drop();
});

const cash = (
  key: string,
  memo: string,
  amt: number,
  side: 'debit' | 'credit',
  day_: number,
  verified = true
) =>
  withTenant(
    ctx,
    (tx) =>
      postTransaction(tx, {
        tenantId: T,
        kind: side === 'debit' ? 'payment' : 'refund',
        sourceType: 'test',
        idempotencyKey: key,
        occurredAt: day(day_),
        verified,
        memo,
        entries: [
          { account: 'processor_cash', side, amountMinor: amt },
          {
            account: side === 'debit' ? 'receivable' : 'refunds',
            side: side === 'debit' ? 'credit' : 'debit',
            amountMinor: amt
          }
        ]
      }),
    { db: appDb }
  );
const proc = (id: string, net: number, d: number) =>
  db.admin`insert into processor_balance_txns (tenant_id, connection_id, external_id, type, amount_minor, net_minor, occurred_at)
    values (${T}, ${CONN}, ${id}, 'charge', ${net}, ${net}, ${day(d)})`;
const recon = (from: string, to: string) =>
  withTenant(
    ctx,
    (tx) =>
      runReconciliation(tx, {
        tenantId: T,
        connectionId: CONN,
        periodStart: from,
        periodEnd: to
      }),
    { db: appDb }
  );

describe('SPEC-3-07 reconciliation', () => {
  it('pure compare names each kind of difference', () => {
    const lines = compareLedgerToProcessor(
      [
        { id: 'l1', memo: 'a', netMinor: 100 },
        { id: 'l2', memo: 'b', netMinor: 50 },
        { id: 'l3', memo: 'c', netMinor: 5 }
      ],
      [
        { externalId: 'a', netMinor: 100 },
        { externalId: 'b', netMinor: 60 },
        { externalId: 'd', netMinor: 7 }
      ]
    );
    expect(Object.fromEntries(lines.map((l) => [l.externalId, l.state]))).toEqual({
      a: 'matched',
      b: 'amount_differs',
      d: 'missing_in_ledger',
      c: 'missing_at_processor'
    });
  });

  it('SPEC-3-07-A7 a scripted month (payments, partial refund, dispute-free fee-free) reconciles to zero', async () => {
    await cash('m-1', 'txn_1', 10_000, 'debit', 2);
    await cash('m-2', 'txn_2', 4_000, 'debit', 5);
    await cash('m-3', 'txn_3r', 1_500, 'credit', 9);
    await proc('txn_1', 10_000, 2);
    await proc('txn_2', 4_000, 5);
    await proc('txn_3r', -1_500, 9);
    const r = await recon('2026-12-01', '2027-01-01');
    expect(r).toMatchObject({ status: 'match', differenceMinor: 0 });
  });

  it('SPEC-3-07-A8 a transaction missing at the processor is reported and the run is a mismatch', async () => {
    await cash('m-4', 'txn_4', 700, 'debit', 12);
    const r = await recon('2026-12-01', '2027-01-01');
    expect(r.status).toBe('mismatch');
    expect(r.differenceMinor).toBe(700);
    const lines =
      await db.admin`select processor_external_id, state from reconciliation_lines where run_id = ${r.runId}`;
    expect(lines).toEqual([{ processor_external_id: 'txn_4', state: 'missing_at_processor' }]);
  });

  it('SPEC-3-07-A1 the ledger total equals the processor total once the missing one arrives', async () => {
    await proc('txn_4', 700, 12);
    const r = await recon('2026-12-01', '2027-01-01');
    expect(r).toMatchObject({ status: 'match', differenceMinor: 0 });
    const run = (
      await db.admin`select ledger_total_minor::int as l, processor_total_minor::int as p from reconciliation_runs where id = ${r.runId}`
    )[0]!;
    expect(run.l).toBe(run.p);
    expect(run.l).toBe(10_000 + 4_000 - 1_500 + 700);
  });

  it('SPEC-3-07-A10 manual-only money is unverified_only, never match', async () => {
    // A period holding only manual money (nothing the processor reports):
    await withTenant(
      ctx,
      (tx) =>
        postTransaction(tx, {
          tenantId: T,
          kind: 'payment',
          sourceType: 'manual',
          idempotencyKey: 'man-2',
          occurredAt: '2026-10-05T12:00:00Z',
          verified: false,
          entries: [
            { account: 'manual_cash', side: 'debit', amountMinor: 50 },
            { account: 'receivable', side: 'credit', amountMinor: 50 }
          ]
        }),
      { db: appDb }
    );
    await withTenant(
      ctx,
      (tx) =>
        postTransaction(tx, {
          tenantId: T,
          kind: 'payment',
          sourceType: 'manual',
          idempotencyKey: 'man-3',
          occurredAt: '2026-10-06T12:00:00Z',
          verified: false,
          entries: [
            { account: 'processor_cash', side: 'debit', amountMinor: 60 },
            { account: 'receivable', side: 'credit', amountMinor: 60 }
          ]
        }),
      { db: appDb }
    );
    const r2 = await recon('2026-10-01', '2026-11-01');
    expect(r2.status).toBe('unverified_only');
  });
});
