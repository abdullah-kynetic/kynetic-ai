import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IDS, seedTwoTenants } from '../../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../../helpers/db';

let db: TestDatabase;
const CLIENT = IDS.tenantB;

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  const [plan] =
    await db.admin`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days)
    values (${CLIENT}, 'p', 0, 0, 1) returning id`;
  await db.admin`insert into billing_subscriptions (tenant_id, plan_id, state) values (${CLIENT}, ${plan!.id}, 'pending')`;
  await db.admin`insert into billing_invoices (tenant_id, stripe_invoice_id, kind, amount_due_minor, status) values (${CLIENT}, 'in_t', 'setup', 0, 'open')`;
  await db.admin`insert into billing_actions (tenant_id, kind, proposed_by) values (${CLIENT}, 'start', 'system')`;
});
afterAll(async () => {
  await db?.drop();
});

describe('SPEC-3-02 Kynetic billing tables', () => {
  it('A1 no default amounts: migrations seed no plan rows and the amount columns have no default', async () => {
    const dir = join(__dirname, '../../../drizzle');
    const sql = readdirSync(dir)
      .filter((f) => f.startsWith('1163_'))
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('\n');
    expect(sql).not.toMatch(/INSERT INTO billing_/i);
    const defaults =
      await db.admin`select column_name, column_default from information_schema.columns
      where table_name = 'billing_plans' and column_name in ('setup_minor','monthly_minor','grace_days')`;
    expect(defaults.every((c) => c.column_default === null)).toBe(true);
    const fresh = await createTestDatabase();
    try {
      expect((await fresh.admin`select count(*)::int as n from billing_plans`)[0]!.n).toBe(0);
    } finally {
      await fresh.drop();
    }
  });

  it('A7 owner, staff and VA roles get zero rows or an error on every billing table; admin reads them', async () => {
    for (const table of [
      'billing_plans',
      'billing_subscriptions',
      'billing_invoices',
      'billing_actions'
    ]) {
      for (const role of ['owner', 'staff', 'va']) {
        const rows = await db.app.begin(async (t) => {
          await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.role', ${role}, true)`;
          return t.unsafe(`select 1 from ${table}`);
        });
        expect(rows.length, `${role} on ${table}`).toBe(0);
      }
      const admin = await db.app.begin(async (t) => {
        await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.user_id', ${IDS.admin}, true), set_config('app.role', 'admin', true)`;
        return t.unsafe(`select 1 from ${table}`);
      });
      expect(admin.length, `admin on ${table}`).toBeGreaterThan(0);
    }
  });

  it('a client role cannot write a billing plan', async () => {
    await expect(
      db.app.begin(async (t) => {
        await t`select set_config('app.tenant_id', ${CLIENT}, true), set_config('app.role', 'owner', true)`;
        await t`insert into billing_plans (tenant_id, name, setup_minor, monthly_minor, grace_days) values (${CLIENT}, 'x', 1, 1, 1)`;
      })
    ).rejects.toThrow();
  });
});
