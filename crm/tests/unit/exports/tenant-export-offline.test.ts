// KOS-124: offline tests for the tenant export (admin/tenant-export.ts) and contact export
// (contacts/export.ts). Synthetic data only. No database, no network: withTenant is replaced by a
// fake transaction that records which tenant each query was filtered on, and fetch throws.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTableColumns, type Table } from "drizzle-orm";
import { FakeStorage } from "@/server/adapters/storage/fake";
import * as schema from "@/server/db/schema";
import type { Db } from "@/server/db/client";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EXPORT_A = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const CALLER_ADMIN = {
  id: "11111111-1111-4111-8111-111111111111",
  kyneticRole: "admin" as const,
};

type Row = Record<string, unknown>;
const store = vi.hoisted(() => ({
  tables: new Map<unknown, Row[]>(),
  tenantFilters: [] as string[],
  audits: [] as unknown[],
}));

/** Pull the first uuid-shaped bound parameter out of a drizzle where clause. */
function boundUuid(node: unknown): string | undefined {
  const re = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const seen = new Set<unknown>();
  const walk = (n: unknown): string | undefined => {
    if (!n || typeof n !== "object" || seen.has(n)) return undefined;
    seen.add(n);
    const o = n as { value?: unknown; queryChunks?: unknown[] };
    if (typeof o.value === "string" && re.test(o.value)) return o.value;
    for (const c of o.queryChunks ?? []) {
      const hit = walk(c);
      if (hit) return hit;
    }
    return undefined;
  };
  return walk(node);
}

function fakeTx() {
  return {
    select(fields: Record<string, unknown>) {
      return {
        from(table: Table) {
          let rows = store.tables.get(table) ?? [];
          const q = {
            where(cond: unknown) {
              const id = boundUuid(cond);
              store.tenantFilters.push(id ?? "none");
              // A tenant_id filter keeps only that tenant; an id filter (tenant_exports) matches id.
              rows = rows.filter((r) => r.tenantId === id || r.id === id);
              return q;
            },
            limit() {
              return q;
            },
            then(resolve: (v: Row[]) => unknown) {
              // Project to the selected columns only, like a real select.
              const cols = getTableColumns(table) as Record<string, unknown>;
              const keyOf = (col: unknown) =>
                Object.keys(cols).find((k) => cols[k] === col);
              const out = rows.map((r) => {
                const o: Row = {};
                for (const [k, col] of Object.entries(fields))
                  o[k] = r[keyOf(col) ?? k];
                return o;
              });
              return Promise.resolve(out).then(resolve);
            },
          };
          return q;
        },
      };
    },
    execute() {
      // countExportRows is replaced in these tests; any use here is a surprise.
      throw new Error("unexpected raw sql");
    },
    update() {
      return { set: () => ({ where: () => Promise.resolve() }) };
    },
  };
}

vi.mock("@/server/tenancy", () => ({
  withTenant: async (_ctx: unknown, fn: (tx: unknown) => unknown) =>
    fn(fakeTx()),
}));
vi.mock("@/server/audit", () => ({
  audit: async (_tx: unknown, entry: unknown) => {
    store.audits.push(entry);
  },
}));
vi.mock("@/server/modules", () => ({ requireModule: async () => undefined }));
vi.mock("@/server/contacts/search", async (orig) => {
  const real = await orig<typeof import("@/server/contacts/search")>();
  return {
    ...real,
    searchContacts: async (ctx: { tenantId: string }) => {
      const rows = (store.tables.get("search") ?? []).filter(
        (r) => r.tenantId === ctx.tenantId,
      );
      return { rows, pageCount: 1 };
    },
  };
});

import {
  runTenantExport,
  countCsvRecords,
  signedTenantExportUrl,
} from "@/server/admin/tenant-export";
import {
  exportContactsCsv,
  buildContactsCsv,
  neutralizeCsvCell,
} from "@/server/contacts/export";
import { can, type Actor } from "@/server/auth/permissions";

const fakeDb = {} as Db;
const noCount = async () => ({}) as Record<string, number>;

function seed() {
  store.tables.clear();
  store.tenantFilters.length = 0;
  store.audits.length = 0;
  const contact = (
    tenantId: string,
    id: string,
    first: string,
    extra: Row = {},
  ) => ({
    tenantId,
    id,
    firstName: first,
    lastName: "Synthetic",
    primaryPhoneE164: "+15550100001",
    primaryEmail: `${first.toLowerCase()}@example.test`,
    status: "new",
    source: "test",
    createdAt: "2026-01-01T00:00:00Z",
    // Secret-like extras that no export column should ever carry.
    apiKey: "sk-SECRET-should-not-export",
    passwordHash: "hash-SECRET",
    ...extra,
  });
  store.tables.set(schema.contacts, [
    contact(A, "c1", "Alice"),
    contact(A, "c2", "Formula", {
      firstName: '=HYPERLINK("http://evil.invalid","x")',
    }),
    contact(B, "c3", "Bob"),
  ]);
  store.tables.set(schema.notes, [
    {
      tenantId: A,
      id: "n1",
      bodyText: "note for A",
      contactId: "c1",
      createdAt: "x",
    },
    {
      tenantId: B,
      id: "n2",
      bodyText: "note for B",
      contactId: "c3",
      createdAt: "x",
    },
  ]);
  store.tables.set(schema.tenantDocuments, [
    {
      tenantId: A,
      id: "d1",
      kind: "agreement",
      title: "A agreement",
      fileKey: `${A}/docs/a.pdf`,
      signedUrl: "https://SECRET",
    },
    {
      tenantId: B,
      id: "d2",
      kind: "agreement",
      title: "B agreement",
      fileKey: `${B}/docs/b.pdf`,
    },
  ]);
  store.tables.set(schema.tenantExports, [
    {
      id: EXPORT_A,
      tenantId: A,
      storageKey: `${A}/exports/one.zip`,
      status: "ready",
    },
  ]);
  store.tables.set("search", [
    {
      tenantId: A,
      firstName: "Alice",
      lastName: "A",
      primaryPhoneE164: "+15550100001",
      primaryEmail: "a@example.test",
      status: "new",
      source: "test",
      tags: ["x", "y"],
      ownerName: "Owner A",
    },
    {
      tenantId: A,
      firstName: "=1+1",
      lastName: "+cmd",
      primaryPhoneE164: "-5",
      primaryEmail: "@evil.test",
      status: "new",
      source: "\t=tab",
      tags: ["\r=t"],
      ownerName: " =sp",
    },
    {
      tenantId: B,
      firstName: "Bob",
      lastName: "B",
      primaryPhoneE164: "+15550100002",
      primaryEmail: "b@example.test",
      status: "new",
      source: "test",
      tags: [],
      ownerName: "Owner B",
    },
  ]);
}

async function exportText(tenantId: string, storage: FakeStorage) {
  await runTenantExport(
    { tenantId, exportId: EXPORT_A },
    { db: fakeDb, storage, countRows: noCount as never },
  );
  const f = await storage.get(`${A}/exports/one.zip`);
  return new TextDecoder().decode(f?.body ?? new Uint8Array());
}

beforeEach(() => {
  seed();
  vi.stubGlobal("fetch", () => {
    throw new Error("NETWORK CALL BLOCKED in offline test");
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("tenant export isolation (admin/tenant-export.ts)", () => {
  it("exporting tenant A returns A rows and none of tenant B", async () => {
    const text = await exportText(A, new FakeStorage());
    for (const s of ["Alice", "note for A", "A agreement"])
      expect(text).toContain(s);
    for (const s of ["Bob", "note for B", "B agreement", `${B}/docs`])
      expect(text).not.toContain(s);
  });

  it("every table query is filtered on the exporting tenant, never B", async () => {
    await exportText(A, new FakeStorage());
    const seen = store.tenantFilters.filter((t) => t === A || t === B);
    expect(seen.length).toBeGreaterThanOrEqual(11);
    expect(seen).not.toContain(B);
  });

  it("omits columns that are not in the export list (secrets, signed urls)", async () => {
    const text = await exportText(A, new FakeStorage());
    for (const s of [
      "sk-SECRET",
      "hash-SECRET",
      "https://SECRET",
      "apiKey",
      "passwordHash",
    ])
      expect(text).not.toContain(s);
  });

  it("neutralises formula characters in exported cells and headers", async () => {
    const text = await exportText(A, new FakeStorage());
    expect(text).toContain(`"'=HYPERLINK(""http://evil.invalid"",""x"")"`);
    expect(text).not.toContain(',"=HYPERLINK');
  });

  it("refuses to mark an export ready when the independent count disagrees", async () => {
    const storage = new FakeStorage();
    await expect(
      runTenantExport(
        { tenantId: A, exportId: EXPORT_A },
        {
          db: fakeDb,
          storage,
          countRows: (async () => ({ "contacts.csv": 99 })) as never,
        },
      ),
    ).rejects.toThrow(/row count mismatch/);
    expect(await storage.get(`${A}/exports/one.zip`)).toBeNull();
  });

  it("countCsvRecords handles quoted newlines", () => {
    expect(countCsvRecords('"h"\n"a\nb"\n"c"\n')).toBe(2);
  });
});

describe("tenant export download (signedTenantExportUrl)", () => {
  it("gives no URL to a VA, a client or a non-uuid tenant", async () => {
    const storage = new FakeStorage();
    for (const kyneticRole of ["va", null] as const)
      await expect(
        signedTenantExportUrl(
          { id: CALLER_ADMIN.id, kyneticRole },
          A,
          EXPORT_A,
          { db: fakeDb, storage },
        ),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      signedTenantExportUrl(CALLER_ADMIN, "not-a-uuid", EXPORT_A, {
        db: fakeDb,
        storage,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("mints a URL only for a key under the tenant prefix", async () => {
    seed();
    store.tables.set(schema.users, [
      { id: CALLER_ADMIN.id, role: "admin", kyneticRole: "admin" },
    ]);
    store.tables.set(schema.tenants, [{ id: A, tenantId: A }]);
    const storage = new FakeStorage();
    const url = await signedTenantExportUrl(CALLER_ADMIN, A, EXPORT_A, {
      db: fakeDb,
      storage,
    });
    expect(url).toContain(`${A}/exports/one.zip`);
    // Same export row requested "as tenant B": key does not start with B, so 404.
    store.tables.set(schema.tenants, [{ id: B, tenantId: B }]);
    await expect(
      signedTenantExportUrl(CALLER_ADMIN, B, EXPORT_A, { db: fakeDb, storage }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("contact export (contacts/export.ts)", () => {
  const actor = (over: Partial<Actor> = {}): Actor => ({
    userId: "u",
    kyneticRole: null,
    viewAs: null,
    membership: {
      tenantId: A,
      role: "owner",
      canExport: false,
      canBulkDelete: false,
    },
    ...over,
  });

  it("tenant A owner gets A contacts and none of B", async () => {
    const csv = await exportContactsCsv(
      { tenantId: A, role: "owner" } as never,
      actor(),
      {},
    );
    expect(csv).toContain('"Alice"');
    expect(csv).not.toContain("Bob");
    expect(csv).not.toContain("b@example.test");
    expect(store.audits).toHaveLength(1);
  });

  it("unauthorised callers get nothing and no audit row", async () => {
    const ctx = { tenantId: A, role: "owner" } as never;
    const denied: Actor[] = [
      actor({
        membership: {
          tenantId: A,
          role: "staff",
          canExport: false,
          canBulkDelete: false,
        },
      }),
      actor({
        membership: {
          tenantId: B,
          role: "owner",
          canExport: true,
          canBulkDelete: true,
        },
      }), // owner of another tenant
      actor({ membership: null, kyneticRole: "va" }),
      actor({ membership: null }),
    ];
    for (const a of denied)
      await expect(exportContactsCsv(ctx, a, {})).rejects.toMatchObject({
        code: "FORBIDDEN",
      });
    expect(store.audits).toHaveLength(0);
    expect(
      can(
        actor({
          membership: {
            tenantId: A,
            role: "staff",
            canExport: true,
            canBulkDelete: false,
          },
        }),
        "export.csv",
        A,
      ),
    ).toBe(true);
  });

  it("export only has the eight documented columns, no secret-like field", async () => {
    const csv = await buildContactsCsv(
      { tenantId: A, role: "owner" } as never,
      {},
      {},
    );
    expect(csv.split("\r\n")[0]).toBe(
      '"firstName","lastName","phone","email","status","source","tags","owner"',
    );
  });

  it("neutralises =, +, -, @ and whitespace-or-control prefixed triggers", async () => {
    const csv = await buildContactsCsv(
      { tenantId: A, role: "owner" } as never,
      {},
      {},
    );
    for (const bad of [
      '"=1+1"',
      '"+cmd"',
      '"-5"',
      '"@evil.test"',
      '"\t=tab"',
      '"\r=t"',
      '" =sp"',
    ])
      expect(csv).not.toContain(bad);
    expect(csv).toContain(`"'=1+1"`);
    expect(csv).toContain(`"'+cmd"`);
    expect(csv).toContain(`"'-5"`);
    expect(csv).toContain(`"'@evil.test"`);
    expect(csv).toContain(`"'\t=tab"`);
    expect(csv).toContain(`"' =sp"`);
  });

  it("FINDING F1: E.164 phones and negative numbers get a leading apostrophe (documents current behaviour)", async () => {
    const csv = await buildContactsCsv(
      { tenantId: A, role: "owner" } as never,
      {},
      {},
    );
    expect(csv).toContain(`"'+15550100001"`);
    expect(neutralizeCsvCell(-5)).toBe(`"'-5"`);
  });

  it("neutralizeCsvCell: null, quotes, benign text", () => {
    expect(neutralizeCsvCell(null)).toBe('""');
    expect(neutralizeCsvCell('a"b')).toBe('"a""b"');
    expect(neutralizeCsvCell("a=b")).toBe('"a=b"');
    expect(neutralizeCsvCell(5)).toBe('"5"');
  });
});
