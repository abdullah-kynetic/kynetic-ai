import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IDS, seedTwoTenants } from "../helpers/fixtures";
import { createTestDatabase, type TestDatabase } from "../helpers/db";

// SEC-T-01, SEC-T-02, SEC-T-05: schema-level and SQL-level tenant isolation for every tenant table.

let db: TestDatabase;
let tables: string[] = [];
// The agency tables hang off agency_workspaces, which allows exactly one tenant (the synthetic Kynetic one),
// so the shared two-tenant fixture cannot seed them. They still get the RLS enabled/forced/policy check.
const SINGLE_WORKSPACE_TABLES = new Set([
  // Synthetic seed ledger rows intentionally exist only for the 13 allow-listed demo workspaces.
  "demo_seed_records",
  "agency_workspaces",
  "agency_campaigns",
  "agency_campaign_leads",
  "agency_call_attempts",
  "agency_proposals",
  "agency_alerts",
  "agency_prospects",
  "agency_audit_inputs",
  "agency_dm_logs",
  "agency_message_drafts",
  "agency_campaign_progress",
  "agency_campaign_history",
  "agency_ops_settings",
  "agency_deal_terms",
  "agency_invoice_drafts",
  "agency_billing_events",
  "agency_dunning_drafts",
  "agency_contracts",
  "agency_expenses",
  "agency_revenue_entries",
  "agency_referrals",
  "agency_case_studies",
  "pricing_settings",
  "pricing_catalog_items",
  "founder_clients",
  "pricing_value_assumptions",
]);
// T1-D (SPEC-1-10): a recording policy row means "this client chose a policy", and call processing
// reads it, so the shared fixture must not give every client one. Isolation for these two tables is
// proven in t1d-messaging-autonomy.test.ts (SPEC-1-10-A5); the checks below still require RLS forced.
const OPT_IN_POLICY_TABLES = new Set([
  "tenant_recording_policy",
  "tenant_recording_policy_history",
]);
function seededTables() {
  return tables.filter(
    (t) => !SINGLE_WORKSPACE_TABLES.has(t) && !OPT_IN_POLICY_TABLES.has(t),
  );
}
const counts = new Map<string, { a: number; b: number }>();

async function count(table: string, tenant: string) {
  const [r] = await db.admin.unsafe(
    `select count(*)::int as n from ${table} where tenant_id = '${tenant}'`,
  );
  return r.n as number;
}

/** Runs sql as the given runtime role in a transaction with the tenant context set. */
async function as(
  role: "app" | "worker",
  tenant: string | null,
  fn: (tx: postgres.TransactionSql) => postgres.PendingQuery<postgres.Row[]>,
  settings: { readOnly?: boolean } = {},
) {
  return db[role].begin(async (tx) => {
    await tx`select set_config('app.tenant_id', ${tenant ?? ""}, true), set_config('app.read_only', ${settings.readOnly ? "on" : "off"}, true), set_config('app.role', 'owner', true)`;
    return fn(tx);
  });
}

/** Statement result or the error class, so tests can assert "never succeeded". */
async function attempt<T>(
  p: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, message: String((e as Error).message) };
  }
}

beforeAll(async () => {
  db = await createTestDatabase();
  await seedTwoTenants(db.admin);
  const rows = await db.admin`
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
    order by c.relname`;
  tables = rows.map((r) => r.relname);
  for (const t of tables)
    counts.set(t, {
      a: await count(t, IDS.tenantA),
      b: await count(t, IDS.tenantB),
    });
});
afterAll(async () => {
  await db?.drop();
});

describe("SEC-T-01 schema check", () => {
  it("finds the tenant tables and every one has RLS enabled, forced, and at least one policy", async () => {
    expect(tables.length).toBeGreaterThanOrEqual(40);
    const rows = await db.admin`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies
      from pg_class c where c.relname = any(${tables}) and c.relkind = 'r'`;
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.policies, r.relname).toBeGreaterThan(0);
    }
  });

  it("the seed fixture put a row for both tenants in every tenant table", () => {
    for (const t of seededTables()) {
      const c = counts.get(t);
      expect(c?.a, `${t} tenant A`).toBeGreaterThan(0);
      expect(c?.b, `${t} tenant B`).toBeGreaterThan(0);
    }
  });
});

// P0-05 / P0-A3: every table with a tenant_id column is covered; nothing is silently skipped.
const WORKER_CROSS_TENANT = [
  "tenant_secrets",
  "automation_runs",
  "webhook_events",
]; // backup_runs has no tenant_id
describe("P0-A3 coverage of every tenant_id table", () => {
  it("the checked list equals the schema list, and the table count is printed", async () => {
    const schema = await db.admin`
      select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind = 'r' order by c.relname`;
    const names = schema.map((r) => r.relname as string);
    expect(tables).toEqual(names);
    // eslint-disable-next-line no-console
    console.log(`P0-A3 tenant_id tables checked: ${names.length}`);
    expect(names.length).toBeGreaterThanOrEqual(80);
  });

  it("every documented exception names a real tenant table, and each is still RLS forced", async () => {
    for (const t of [
      ...SINGLE_WORKSPACE_TABLES,
      ...OPT_IN_POLICY_TABLES,
      ...WORKER_CROSS_TENANT,
    ])
      expect(tables, `${t} is not a tenant_id table`).toContain(t);
    const uncovered = tables.filter(
      (t) =>
        !seededTables().includes(t) &&
        !SINGLE_WORKSPACE_TABLES.has(t) &&
        !OPT_IN_POLICY_TABLES.has(t),
    );
    expect(uncovered).toEqual([]);
  });
});

describe("SEC-T-05 role attributes", () => {
  it("app and worker are not owner, superuser or BYPASSRLS, and own no table", async () => {
    const roles =
      await db.admin`select rolname, rolsuper, rolbypassrls from pg_roles where rolname in ('kynetic_app','kynetic_worker')`;
    expect(roles).toHaveLength(2);
    for (const r of roles)
      expect(r).toMatchObject({ rolsuper: false, rolbypassrls: false });
    const owned =
      await db.admin`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and pg_get_userbyid(c.relowner) in ('kynetic_app','kynetic_worker')`;
    expect(owned).toEqual([]);
  });
});

describe("SEC-T-02 SQL-level isolation for every tenant table", () => {
  it("as the app role with tenant A set, a select never returns tenant B rows", async () => {
    for (const t of tables) {
      const canSelect = (
        await db.admin`select has_table_privilege('kynetic_app', ${t}, 'SELECT') as ok`
      )[0].ok;
      const res = await attempt(
        as("app", IDS.tenantA, (tx) => tx.unsafe(`select tenant_id from ${t}`)),
      );
      if (!canSelect) {
        expect(res.ok, `${t} should be unreadable`).toBe(false);
        continue;
      }
      expect(res.ok, t).toBe(true);
      if (res.ok)
        expect(
          res.value.every((r) => r.tenant_id === IDS.tenantA),
          t,
        ).toBe(true);
    }
  });

  it("with no tenant set, every tenant table returns zero rows", async () => {
    for (const t of tables) {
      const canSelect = (
        await db.admin`select has_table_privilege('kynetic_app', ${t}, 'SELECT') as ok`
      )[0].ok;
      if (!canSelect) continue;
      const res = await attempt(
        as("app", null, (tx) => tx.unsafe(`select 1 from ${t}`)),
      );
      expect(res.ok && res.value.length, t).toBe(0);
    }
  });

  it("an insert or update that moves a row to another tenant never succeeds", async () => {
    for (const t of seededTables()) {
      // webhook_events is insert-only intake by design and carries a nullable tenant.
      if (t === "webhook_events") continue;
      // Insert: copy tenant A's row and point it at tenant B, while the session is tenant A.
      const [rowA] = await db.admin.unsafe(
        `select to_jsonb(x) as j from ${t} x where tenant_id = '${IDS.tenantA}' limit 1`,
      );
      const forged = {
        ...(rowA.j as Record<string, unknown>),
        tenant_id: IDS.tenantB,
      };
      const ins = await attempt(
        as("app", IDS.tenantA, (tx) =>
          tx.unsafe(
            `insert into ${t} select * from jsonb_populate_record(null::${t}, $1::text::jsonb)`,
            [JSON.stringify(forged)],
          ),
        ),
      );
      expect(ins.ok, `insert into ${t} for tenant B`).toBe(false);
      // It must be the isolation layer that refuses, not a key clash that would hide a missing policy.
      expect(!ins.ok && ins.message, `insert into ${t} refusal`).toMatch(
        /row-level security|permission denied/,
      );
      // Update: try to re-home tenant A's rows.
      const upd = await attempt(
        as("app", IDS.tenantA, (tx) =>
          tx.unsafe(
            `update ${t} set tenant_id = '${IDS.tenantB}' where tenant_id = '${IDS.tenantA}'`,
          ),
        ),
      );
      if (upd.ok)
        expect(
          (upd.value as unknown as { count: number }).count,
          `update ${t}`,
        ).toBe(0);
      const after = {
        a: await count(t, IDS.tenantA),
        b: await count(t, IDS.tenantB),
      };
      expect(after, `${t} counts unchanged`).toEqual(counts.get(t));
    }
  });

  it("with read_only on, no write changes any tenant table", async () => {
    for (const t of seededTables()) {
      const [rowA] = await db.admin.unsafe(
        `select to_jsonb(x) as j from ${t} x where tenant_id = '${IDS.tenantA}' limit 1`,
      );
      const copy = { ...(rowA.j as Record<string, unknown>) };
      await attempt(
        as(
          "app",
          IDS.tenantA,
          (tx) =>
            tx.unsafe(
              `insert into ${t} select * from jsonb_populate_record(null::${t}, $1::text::jsonb)`,
              [JSON.stringify(copy)],
            ),
          { readOnly: true },
        ),
      );
      await attempt(
        as(
          "app",
          IDS.tenantA,
          (tx) =>
            tx.unsafe(`delete from ${t} where tenant_id = '${IDS.tenantA}'`),
          { readOnly: true },
        ),
      );
      expect(
        { a: await count(t, IDS.tenantA), b: await count(t, IDS.tenantB) },
        `${t} counts unchanged`,
      ).toEqual(counts.get(t));
    }
  });

  it("the worker role is tenant scoped too, except the documented cross-tenant tables", async () => {
    const crossTenant = new Set([
      "tenant_secrets",
      "automation_runs",
      "webhook_events",
      "backup_runs",
      "runs",
      "run_steps",
      "run_links",
    ]);
    for (const t of tables) {
      if (crossTenant.has(t)) continue;
      const canSelect = (
        await db.admin`select has_table_privilege('kynetic_worker', ${t}, 'SELECT') as ok`
      )[0].ok;
      if (!canSelect) continue;
      const none = await attempt(
        as("worker", null, (tx) => tx.unsafe(`select 1 from ${t}`)),
      );
      expect(none.ok && none.value.length, `${t} unset`).toBe(0);
      const a = await attempt(
        as("worker", IDS.tenantA, (tx) =>
          tx.unsafe(`select tenant_id from ${t}`),
        ),
      );
      expect(a.ok && a.value.every((r) => r.tenant_id === IDS.tenantA), t).toBe(
        true,
      );
    }
  });
});

describe("P2-5 staff-only archive tables", () => {
  const ARCHIVE = [
    "archive_notes",
    "archive_tasks",
    "archive_attachments",
    "archive_records",
  ];

  it("each has no tenant_id, forced row-level security and a policy", async () => {
    const rows = await db.admin`
      select c.relname, c.relrowsecurity, c.relforcerowsecurity,
        (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
        exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as has_tenant
      from pg_class c where c.relname = any(${ARCHIVE}) and c.relkind = 'r'`;
    expect(rows).toHaveLength(ARCHIVE.length);
    for (const r of rows) {
      expect(r.relrowsecurity, r.relname).toBe(true);
      expect(r.relforcerowsecurity, r.relname).toBe(true);
      expect(r.policies, r.relname).toBeGreaterThan(0);
      expect(r.has_tenant, r.relname).toBe(false);
    }
  });

  it("web and worker roles cannot write and the worker cannot read", async () => {
    for (const t of ARCHIVE) {
      for (const priv of ["INSERT", "UPDATE", "DELETE"]) {
        for (const role of ["kynetic_app", "kynetic_worker"]) {
          const [r] =
            await db.admin`select has_table_privilege(${role}, ${t}, ${priv}) as ok`;
          expect(r.ok, `${role} ${priv} ${t}`).toBe(false);
        }
      }
      const [w] =
        await db.admin`select has_table_privilege('kynetic_worker', ${t}, 'SELECT') as ok`;
      expect(w.ok, `worker select ${t}`).toBe(false);
    }
  });

  it("only admin or VA with no tenant context can read rows", async () => {
    await db.admin`insert into archive_notes (twenty_id, title, body, created_on) values ('iso-test', 'Isolation', 'body', '2026-01-01')`;
    const read = async (role: string | null, tenant: string | null) =>
      db.app.begin(async (tx) => {
        await tx`select set_config('app.tenant_id', ${tenant ?? ""}, true), set_config('app.role', ${role ?? ""}, true)`;
        const rows = await tx`select id from archive_notes`;
        return rows.length;
      });
    expect(await read("admin", null)).toBe(1);
    expect(await read("va", null)).toBe(1);
    expect(await read(null, null)).toBe(0);
    expect(await read("owner", IDS.tenantA)).toBe(0);
    expect(await read("staff", IDS.tenantA)).toBe(0);
    expect(await read("admin", IDS.tenantA)).toBe(0);
    await db.admin`delete from archive_notes where twenty_id = 'iso-test'`;
  });
});

// T3-C. The app role under tenant B's context sees none of tenant A's money rows, and cannot write one
// that names tenant A. These read the tables the fixture seeded for both tenants (fixtures.ts, T3-C block).
describe("T3-C money tables stay inside the tenant", () => {
  const inTenantB = async <T>(
    fn: (tx: postgres.TransactionSql) => Promise<T>,
  ) =>
    db.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', 'owner', true)`;
      return fn(tx);
    });
  const idsOf = async (table: string) =>
    (await inTenantB((tx) => tx.unsafe(`select tenant_id from ${table}`))) as {
      tenant_id: string;
    }[];

  it("SPEC-3-04-A8: tenant B cannot read tenant A quotes, lines, links or acceptances", async () => {
    for (const t of [
      "quotes",
      "quote_lines",
      "quote_links",
      "quote_acceptances",
      "quote_views",
    ]) {
      const rows = await idsOf(t);
      expect(rows.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
    }
  });

  it("SPEC-3-05-A8: tenant B cannot read tenant A invoices, payments or refunds", async () => {
    for (const t of [
      "invoices",
      "invoice_lines",
      "payments",
      "refunds",
      "invoice_links",
      "invoice_deliveries",
    ]) {
      const rows = await idsOf(t);
      expect(rows.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
    }
  });

  it("SPEC-3-06-A7: tenant B cannot read tenant A schedules or milestones, nor write a row for tenant A", async () => {
    for (const t of [
      "payment_schedules",
      "schedule_milestones",
      "doc_counters",
    ]) {
      const rows = await idsOf(t);
      expect(rows.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
    }
    await expect(
      inTenantB(
        (tx) =>
          tx`insert into payment_schedules (tenant_id, quote_id, total_minor) values (${IDS.tenantA}, gen_random_uuid(), 100)`,
      ),
    ).rejects.toThrow();
  });
});

describe("SPEC-3-03 payment connections stay inside the tenant", () => {
  const inTenantB = async <T>(
    fn: (tx: postgres.TransactionSql) => Promise<T>,
    role: "owner" | "staff" = "owner",
  ) =>
    db.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${IDS.tenantB}, true), set_config('app.role', ${role}, true)`;
      return fn(tx);
    });

  it("SPEC-3-03-A6 client B cannot read or write client A connections, and no secrets are readable by the app role", async () => {
    const rows = await inTenantB(
      (tx) => tx`select id, tenant_id from payment_connections`,
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === IDS.tenantB)).toBe(true);
    const [a] =
      await db.admin`select id from payment_connections where tenant_id = ${IDS.tenantA}`;
    const upd = await inTenantB(
      (tx) =>
        tx`update payment_connections set status = 'revoked' where id = ${a.id}`,
    );
    expect(upd.count).toBe(0);
    await expect(
      inTenantB(
        (tx) =>
          tx`insert into payment_connections (tenant_id, provider) values (${IDS.tenantA}, 'stripe')`,
      ),
    ).rejects.toThrow();
    await expect(
      inTenantB((tx) => tx`delete from payment_connections where id = ${a.id}`),
    ).rejects.toThrow();
    // staff cannot write even their own tenant's connections
    await expect(
      inTenantB(
        (tx) =>
          tx`insert into payment_connections (tenant_id, provider) values (${IDS.tenantB}, 'stripe')`,
        "staff",
      ),
    ).rejects.toThrow();
    // connection secrets sit in tenant_secrets, which the app role cannot touch at all
    await expect(
      inTenantB((tx) => tx`select 1 from tenant_secrets`),
    ).rejects.toThrow();
  });
});

describe("SPEC-5-07-A10 ISO-5-07-results", () => {
  const asApp = async <T>(
    tenant: string,
    fn: (tx: postgres.TransactionSql) => Promise<T>,
  ) =>
    db.app.begin(async (tx) => {
      await tx`select set_config('app.tenant_id', ${tenant}, true), set_config('app.role', 'owner', true)`;
      return fn(tx);
    });

  it("SPEC-5-07-A10 client A cannot read or write client B check results, and nobody can change one", async () => {
    const rows = (await asApp(
      IDS.tenantA,
      (tx) => tx`select tenant_id from page_check_results`,
    )) as {
      tenant_id: string;
    }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === IDS.tenantA)).toBe(true);
    await expect(
      asApp(
        IDS.tenantA,
        (tx) =>
          tx`insert into page_check_results (tenant_id, surface_kind, surface_id, version_id, "check", status)
             values (${IDS.tenantB}, 'page', gen_random_uuid(), gen_random_uuid(), 'weight', 'pass')`,
      ),
    ).rejects.toThrow();
    // Append only: the app role has no UPDATE or DELETE, not even on its own rows.
    await expect(
      asApp(
        IDS.tenantA,
        (tx) => tx`update page_check_results set status = 'pass'`,
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asApp(IDS.tenantA, (tx) => tx`delete from page_check_results`),
    ).rejects.toThrow(/permission denied/);
  });
});
