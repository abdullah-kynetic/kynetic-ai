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
    const one = readFileSync('drizzle/1097_shop_ops_module.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    await db.admin.unsafe(one[0]!);
    await db.admin`delete from module_catalog where module_key in ('forms', 'surveys', 'sites', 'field_mode', 'email_marketing')`;
    for (const statement of one.slice(1)) await db.admin.unsafe(statement);
    // Each later migration that widened the check (1220 forms, 1230 surveys and sites, 1260 field mode) is replayed in order.
    for (const file of ['drizzle/1220_forms_core.sql', 'drizzle/1230_surveys.sql']) {
      const later = readFileSync(file, 'utf8').split('--> statement-breakpoint');
      for (const statement of later.filter((st) => st.includes('module_catalog')))
        await db.admin.unsafe(statement);
    }
    const field = readFileSync('drizzle/1260_field_mode.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const statement of field.slice(0, 5)) await db.admin.unsafe(statement);
    // 1245 is last in the journal and rebuilds the check from the keys already present.
    const email = readFileSync('drizzle/1245_email_broadcasts.sql', 'utf8').split(
      '--> statement-breakpoint'
    );
    for (const statement of email.filter((st) => st.includes('module_catalog')))
      await db.admin.unsafe(statement);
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
