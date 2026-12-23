import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '@/server/db/client';
import { requireModule, ModuleDisabledError, MODULE_KEYS } from '@/server/modules';
import { getTenantModules, setTenantModule, type ModuleActor } from '@/server/modules/admin';
import { ctx, IDS, seedTwoTenants } from '../helpers/fixtures';
import { createTestDatabase, type TestDatabase } from '../helpers/db';

let db: TestDatabase;
let opts: { db: ReturnType<typeof createDb> };
const admin: ModuleActor = { id: IDS.admin, kyneticRole: 'admin' };

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  opts = { db: createDb(db.app) };
});
afterAll(async () => {
  await db?.drop();
});

describe('A-1 shop_ops is a module key', () => {
  it('is in MODULE_KEYS and has a module_catalog row, off by default', async () => {
    expect(MODULE_KEYS).toContain('shop_ops');
    const rows = await db.admin`select module_key, always_on from module_catalog
      where module_key = 'shop_ops'`;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.always_on).toBe(false);
  });

  it('the guard refuses while off and allows once an admin switches it on', async () => {
    await expect(requireModule(ctx.ownerA(), 'shop_ops', opts)).rejects.toBeInstanceOf(
      ModuleDisabledError
    );
    await setTenantModule(
      admin,
      { tenantId: IDS.tenantA, moduleKey: 'shop_ops', enabled: true },
      opts
    );
    await expect(requireModule(ctx.ownerA(), 'shop_ops', opts)).resolves.toBeUndefined();
    // Tenant B was never switched on: the flag does not leak across tenants.
    await expect(requireModule(ctx.ownerB(), 'shop_ops', opts)).rejects.toBeInstanceOf(
      ModuleDisabledError
    );
  });

  it('the admin module list includes shop_ops', async () => {
    const { modules } = await getTenantModules(admin, IDS.tenantA, opts);
    expect(modules.map((m) => m.moduleKey)).toContain('shop_ops');
  });
});

describe('A-2 the migration is idempotent', () => {
  it('running 1097 again changes nothing and adds no second row', async () => {
    // 1097 narrows the module_key check to its own list, so later modules (1220 added `forms`, 1245 `email_marketing`) must be
    // out of the way while it re-runs and is put back by the later migration, as on a fresh database.
    const before = await db.admin`select count(*)::int as n from module_catalog`;
    await db.admin`alter table module_catalog no force row level security`;
    await db.admin`delete from module_catalog where module_key in ('forms', 'surveys', 'sites', 'field_mode', 'quotes', 'invoices', 'email_marketing', 'collections', 'custom_domains', 'ai_receptionist', 'referral_requests', 'seo', 'quote_calculator')`;
    const one = readFileSync('drizzle/1097_shop_ops_module.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const statement of one) await db.admin.unsafe(statement);
    // Later migrations widen the check again; put their widening back in journal order, as a full re-run would.
    const later = (file: string, count?: number) =>
      readFileSync(`drizzle/${file}.sql`, 'utf8')
        .split('--> statement-breakpoint')
        .filter((st) => st.includes('module_catalog'))
        .slice(0, count);
    for (const statement of later('1220_forms_core')) await db.admin.unsafe(statement);
    for (const statement of later('1230_surveys')) await db.admin.unsafe(statement);
    const field = readFileSync('drizzle/1260_field_mode.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const statement of field.slice(0, 5)) await db.admin.unsafe(statement);
    for (const statement of later('1175_quotes')) await db.admin.unsafe(statement);
    // 1245 is last in the journal and rebuilds the check from the keys already present.
    for (const statement of later('1245_email_broadcasts')) await db.admin.unsafe(statement);
    // 1371 adds `collections` the same way, after 1245.
    for (const statement of later('1371_collections')) await db.admin.unsafe(statement);
    // 1381 adds `custom_domains` the same way, after 1371.
    for (const statement of later('1381_tenant_hosts_phase7')) await db.admin.unsafe(statement);
    // 1570 adds `ai_receptionist` the same way, after 1381.
    for (const statement of later('1570_ai_receptionist')) await db.admin.unsafe(statement);
    // 1590 adds `referral_requests` last, the same way.
    for (const statement of later('1590_referral_requests')) await db.admin.unsafe(statement);
    // 1560 adds `seo` last, the same way.
    for (const statement of later('1560_seo')) await db.admin.unsafe(statement);
    // 1600 adds `quote_calculator` last, the same way.
    for (const statement of later('1600_quote_calculator')) await db.admin.unsafe(statement);
    const after = await db.admin`select count(*)::int as n from module_catalog`;
    expect(after[0]!.n).toBe(before[0]!.n);
    const force =
      await db.admin`select relforcerowsecurity from pg_class where relname = 'module_catalog'`;
    expect(force[0]!.relforcerowsecurity).toBe(true);
  });

  it('the check constraint still rejects an unknown module key', async () => {
    await expect(
      db.admin`insert into module_catalog (module_key, label) values ('nope', 'Nope')`
    ).rejects.toThrow();
  });
});
