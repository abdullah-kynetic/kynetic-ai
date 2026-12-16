import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { postTransaction } from '@/server/billing/ledger';
import { withTenant } from '@/server/tenancy';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let db: TestDatabase;
let appDb: ReturnType<typeof createDb>;
const A = IDS.tenantA;
const B = IDS.tenantB;
const ctxA = { tenantId: A, role: 'system' as const };

const legs = (n: number) => [
  {
    account: 'processor_cash' as const,
    side: 'debit' as const,
    amountMinor: n
  },
  { account: 'receivable' as const, side: 'credit' as const, amountMinor: n }
];
const base = (key: string, n = 500) => ({
  tenantId: A,
  kind: 'payment' as const,
  sourceType: 'test',
  idempotencyKey: key,
  occurredAt: '2026-12-01T00:00:00Z',
  verified: true,
  entries: legs(n)
});

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  appDb = createDb(db.app);
});
afterAll(async () => {
  await db?.drop();
});

describe('SPEC-3-07 ledger', () => {
  it('SPEC-3-07-A4 the same idempotency key twice leaves one transaction', async () => {
    const first = await withTenant(ctxA, (tx) => postTransaction(tx, base('k-dup')), { db: appDb });
    const second = await withTenant(ctxA, (tx) => postTransaction(tx, base('k-dup')), {
      db: appDb
    });
    expect(first.created).toBe(true);
    expect(second).toEqual({ id: first.id, created: false });
    const rows =
      await db.admin`select count(*)::int as n from ledger_entries where transaction_id = ${first.id}`;
    expect(rows[0].n).toBe(2);
  });

  it('SPEC-3-07-A3 an unbalanced transaction is refused in code and at commit by the database', async () => {
    await expect(
      withTenant(
        ctxA,
        (tx) =>
          postTransaction(tx, {
            ...base('k-unbal'),
            entries: [legs(5)[0]!, legs(4)[1]!]
          }),
        { db: appDb }
      )
    ).rejects.toThrow();
    // Bypass the code check: raw one-sided insert must fail when the transaction commits.
    await expect(
      db.admin.begin(async (sql) => {
        const [t] =
          await sql`insert into ledger_transactions (tenant_id, kind, source_type, idempotency_key, occurred_at, verified)
          values (${A}, 'adjustment', 'raw', 'k-raw', now(), true) returning id`;
        await sql`insert into ledger_entries (tenant_id, transaction_id, account, side, amount_minor)
          values (${A}, ${t!.id}, 'revenue', 'credit', 10)`;
      })
    ).rejects.toThrow(/unbalanced/);
    const n =
      await db.admin`select count(*)::int as n from ledger_transactions where idempotency_key = 'k-raw'`;
    expect(n[0].n).toBe(0);
  });

  it('SPEC-3-07-A9 non-USD amounts are refused', async () => {
    await expect(
      withTenant(
        ctxA,
        (tx) =>
          postTransaction(tx, {
            ...base('k-eur'),
            entries: legs(5).map((l) => ({ ...l, currency: 'EUR' }))
          }),
        { db: appDb }
      )
    ).rejects.toThrow();
    await expect(
      db.admin`insert into ledger_transactions (tenant_id, kind, source_type, idempotency_key, occurred_at, verified)
        values (${A}, 'adjustment', 'raw', 'k-eur2', now(), true)`.then(
        async () =>
          db.admin`insert into ledger_entries (tenant_id, transaction_id, account, side, amount_minor, currency)
          select ${A}, id, 'revenue', 'credit', 5, 'EUR' from ledger_transactions where idempotency_key = 'k-eur2'`
      )
    ).rejects.toThrow();
  });

  it('SPEC-3-07-A2 no role can update, delete or truncate a ledger row', async () => {
    const { id } = await withTenant(ctxA, (tx) => postTransaction(tx, base('k-immutable')), {
      db: appDb
    });
    for (const sql of [db.app, db.worker]) {
      await expect(
        sql.begin(async (t) => {
          await t`select set_config('app.tenant_id', ${A}, true), set_config('app.role', 'system', true)`;
          await t`update ledger_entries set amount_minor = 1 where transaction_id = ${id}`;
        })
      ).rejects.toThrow();
      await expect(
        sql.begin(async (t) => {
          await t`select set_config('app.tenant_id', ${A}, true), set_config('app.role', 'system', true)`;
          await t`delete from ledger_transactions where id = ${id}`;
        })
      ).rejects.toThrow();
      await expect(sql`truncate ledger_entries`).rejects.toThrow();
    }
    // Even a superuser (RLS bypassed) is stopped by the trigger.
    await expect(
      db.admin`update ledger_transactions set memo = 'x' where id = ${id}`
    ).rejects.toThrow(/append-only|permission/);
    await expect(db.admin`delete from ledger_entries where transaction_id = ${id}`).rejects.toThrow(
      /append-only|permission/
    );
  });

  it('SPEC-3-07-A6 tenant B cannot read or post for tenant A', async () => {
    await withTenant(ctxA, (tx) => postTransaction(tx, base('k-iso')), {
      db: appDb
    });
    const seen = await withTenant(
      { tenantId: B, role: 'system' },
      (tx) =>
        tx.execute(
          sql`select count(*)::int as n from ledger_transactions where idempotency_key = 'k-iso'`
        ),
      { db: appDb }
    );
    expect((seen as unknown as { n: number }[])[0]!.n).toBe(0);
    await expect(
      withTenant({ tenantId: B, role: 'system' }, (tx) => postTransaction(tx, base('k-cross')), {
        db: appDb
      })
    ).rejects.toThrow();
  });

  it('SPEC-3-07-A5 a refund adds offsetting entries and leaves the originals unchanged', async () => {
    const pay = await withTenant(ctxA, (tx) => postTransaction(tx, base('k-pay-r', 1000)), {
      db: appDb
    });
    const before =
      await db.admin`select sum(amount_minor)::int as n from ledger_entries where transaction_id = ${pay.id}`;
    await withTenant(
      ctxA,
      (tx) =>
        postTransaction(tx, {
          ...base('k-ref-r', 400),
          kind: 'refund',
          reversesTransactionId: pay.id,
          entries: [
            { account: 'refunds', side: 'debit', amountMinor: 400 },
            { account: 'processor_cash', side: 'credit', amountMinor: 400 }
          ]
        }),
      { db: appDb }
    );
    const after =
      await db.admin`select sum(amount_minor)::int as n from ledger_entries where transaction_id = ${pay.id}`;
    expect(after[0].n).toBe(before[0].n);
    const net =
      await db.admin`select sum(case when side='debit' then amount_minor else -amount_minor end)::int as n
      from ledger_entries where account = 'processor_cash' and transaction_id in (select id from ledger_transactions where idempotency_key in ('k-pay-r','k-ref-r'))`;
    expect(net[0].n).toBe(600);
  });
});
