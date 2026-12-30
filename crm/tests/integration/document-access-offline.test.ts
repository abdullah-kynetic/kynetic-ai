import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { FakeStorage } from "@/server/adapters/storage/fake";
import { createDb } from "@/server/db/client";
import {
  deleteTenantDocument,
  getTenantDocumentUrl,
  listAdminTenantDocuments,
  listTenantDocuments,
  replaceTenantDocument,
  uploadTenantDocument,
} from "@/server/documents";
import { MAX_DOCUMENT_BYTES } from "@/server/documents/pdf-file";
import type { Actor } from "@/server/auth/permissions";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { ctx, IDS, seedTwoTenants } from "../helpers/fixtures";

// KOS-171: offline tests. Real local Postgres + in-memory FakeStorage; any network call fails the test.
let tdb: TestDatabase;
let db: ReturnType<typeof createDb>;
let storage: FakeStorage;

const admin: Actor = {
  userId: IDS.admin,
  kyneticRole: "admin",
  membership: null,
  viewAs: null,
};
const va: Actor = {
  userId: IDS.va,
  kyneticRole: "va",
  membership: null,
  viewAs: null,
};
const member = (
  tenantId: string,
  userId: string,
  role: "owner" | "staff",
): Actor => ({
  userId,
  kyneticRole: null,
  membership: { tenantId, role, canExport: false, canBulkDelete: false },
  viewAs: null,
});
const ownerA = member(IDS.tenantA, IDS.ownerA, "owner");
const staffA = member(IDS.tenantA, IDS.staffA, "staff");
const ownerB = member(IDS.tenantB, IDS.ownerB, "owner");
const stranger: Actor = {
  userId: IDS.va,
  kyneticRole: null,
  membership: null,
  viewAs: null,
};

const adminCtx = (tenantId: string) => ({
  tenantId,
  userId: IDS.admin,
  role: "admin" as const,
});
const meta = {
  title: "Synthetic doc",
  kind: "other" as const,
  fileName: "doc.pdf",
};
const pdf = (label = "x") => new TextEncoder().encode(`%PDF-1.7\n${label}`);
const opts = () => ({ db, storage });
const upload = (tenantId: string, label = "x") =>
  uploadTenantDocument(adminCtx(tenantId), admin, meta, pdf(label), opts());

let fetchSpy: ReturnType<typeof vi.fn>;
beforeAll(async () => {
  tdb = await createTestDatabase();
  await seedTwoTenants(tdb.admin);
  db = createDb(tdb.app);
});
afterAll(async () => tdb?.drop());
beforeEach(() => {
  storage = new FakeStorage();
  fetchSpy = vi.fn(() => {
    throw new Error("unmocked network call");
  });
  vi.stubGlobal("fetch", fetchSpy);
});
afterEach(() => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe("cross-tenant access", () => {
  it("tenant A opens its own document and is refused tenant B’s", async () => {
    const a = await upload(IDS.tenantA, "a");
    const b = await upload(IDS.tenantB, "b");
    const own = await getTenantDocumentUrl(ctx.ownerA(), ownerA, a.id, opts());
    expect(storage.fetchSigned(own.url)?.body).toEqual(pdf("a"));
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), ownerA, b.id, opts()),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    // symmetric
    await expect(
      getTenantDocumentUrl(ctx.ownerB(), ownerB, a.id, opts()),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("refuses a caller whose membership is tenant A but whose context names tenant B", async () => {
    const b = await upload(IDS.tenantB);
    await expect(
      getTenantDocumentUrl(ctx.ownerB(), ownerA, b.id, opts()),
    ).rejects.toBeTruthy();
    await expect(
      listTenantDocuments(ctx.ownerB(), ownerA, { db }),
    ).rejects.toBeTruthy();
  });
  it("refuses a caller with no membership and no Kynetic role", async () => {
    const a = await upload(IDS.tenantA);
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), stranger, a.id, opts()),
    ).rejects.toBeTruthy();
    await expect(
      listTenantDocuments(ctx.ownerA(), stranger, { db }),
    ).rejects.toBeTruthy();
  });
  it("lists only the caller’s tenant documents", async () => {
    const a = await upload(IDS.tenantA);
    const b = await upload(IDS.tenantB);
    const ids = (await listTenantDocuments(ctx.ownerA(), ownerA, { db })).map(
      (d) => d.id,
    );
    expect(ids).toContain(a.id);
    expect(ids).not.toContain(b.id);
  });
  it("signed URLs name only the tenant’s own storage prefix", async () => {
    const a = await upload(IDS.tenantA);
    const { url } = await getTenantDocumentUrl(
      ctx.ownerA(),
      ownerA,
      a.id,
      opts(),
    );
    expect(decodeURIComponent(url)).toContain(
      `${IDS.tenantA}/documents/${a.id}/`,
    );
    expect(url).not.toContain(IDS.tenantB);
  });
  it("delete and replace of another tenant’s document are NOT_FOUND and change nothing", async () => {
    const b = await upload(IDS.tenantB);
    await expect(
      deleteTenantDocument(adminCtx(IDS.tenantA), admin, b.id, opts()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      replaceTenantDocument(
        adminCtx(IDS.tenantA),
        admin,
        b.id,
        meta,
        pdf(),
        opts(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const rows =
      await tdb.admin`select deleted_at, superseded_by from tenant_documents where id = ${b.id}`;
    expect(rows[0]).toMatchObject({ deleted_at: null, superseded_by: null });
  });
});

describe("role permissions", () => {
  it("staff and owner may read; only Kynetic admin may upload, replace, delete or admin-list", async () => {
    const a = await upload(IDS.tenantA);
    expect(
      await getTenantDocumentUrl(ctx.staffA(), staffA, a.id, opts()),
    ).toHaveProperty("url");
    for (const actor of [ownerA, staffA]) {
      await expect(
        uploadTenantDocument(ctx.ownerA(), actor, meta, pdf(), opts()),
      ).rejects.toBeTruthy();
      await expect(
        replaceTenantDocument(ctx.ownerA(), actor, a.id, meta, pdf(), opts()),
      ).rejects.toBeTruthy();
      await expect(
        deleteTenantDocument(ctx.ownerA(), actor, a.id, opts()),
      ).rejects.toBeTruthy();
      await expect(
        listAdminTenantDocuments(ctx.ownerA(), actor, { db }),
      ).rejects.toBeTruthy();
    }
    expect(
      await listAdminTenantDocuments(adminCtx(IDS.tenantA), admin, { db }),
    ).toBeTruthy();
  });
  it("a VA without view-as is refused reads and every write", async () => {
    const a = await upload(IDS.tenantA);
    await expect(
      getTenantDocumentUrl(adminCtx(IDS.tenantA), va, a.id, opts()),
    ).rejects.toBeTruthy();
    await expect(
      listTenantDocuments(adminCtx(IDS.tenantA), va, { db }),
    ).rejects.toBeTruthy();
    await expect(
      uploadTenantDocument(adminCtx(IDS.tenantA), va, meta, pdf(), opts()),
    ).rejects.toBeTruthy();
    await expect(
      deleteTenantDocument(adminCtx(IDS.tenantA), va, a.id, opts()),
    ).rejects.toBeTruthy();
  });
});

describe("invalid input, limits and missing documents", () => {
  it.each([
    ["text file", { ...meta, fileName: "a.txt" }, pdf()],
    ["exe", { ...meta, fileName: "a.exe" }, pdf()],
    [
      "pdf name, html body",
      meta,
      new TextEncoder().encode("<html>hello world</html>"),
    ],
    ["empty body", meta, new Uint8Array(0)],
  ])("upload refuses %s and stores nothing", async (_n, input, body) => {
    await expect(
      uploadTenantDocument(adminCtx(IDS.tenantA), admin, input, body, opts()),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await storage.list("")).toHaveLength(0);
  });
  it("upload refuses a body over the size cap and accepts exactly the cap", async () => {
    const over = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
    over.set(pdf());
    await expect(
      uploadTenantDocument(adminCtx(IDS.tenantA), admin, meta, over, opts()),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await storage.list("")).toHaveLength(0);
    const at = new Uint8Array(MAX_DOCUMENT_BYTES);
    at.set(pdf());
    const ok = await uploadTenantDocument(
      adminCtx(IDS.tenantA),
      admin,
      meta,
      at,
      opts(),
    );
    expect(ok.id).toBeTruthy();
  });
  it.each([
    ["unknown field", { ...meta, extra: 1 }],
    ["bad kind", { ...meta, kind: "secret" }],
    ["blank title", { ...meta, title: "  " }],
    ["overlong title", { ...meta, title: "x".repeat(201) }],
    ["null", null],
  ])("upload refuses invalid metadata: %s", async (_n, input) => {
    await expect(
      uploadTenantDocument(adminCtx(IDS.tenantA), admin, input, pdf(), opts()),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
  it("replace refuses invalid file types and leaves the original current", async () => {
    const a = await upload(IDS.tenantA);
    await expect(
      replaceTenantDocument(
        adminCtx(IDS.tenantA),
        admin,
        a.id,
        { ...meta, fileName: "a.txt" },
        pdf(),
        opts(),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    const ids = (await listTenantDocuments(ctx.ownerA(), ownerA, { db })).map(
      (d) => d.id,
    );
    expect(ids).toContain(a.id);
  });
  it("a missing document id is NOT_FOUND; a malformed id is a validation error", async () => {
    const missing = "99999999-9999-4999-8999-999999999999";
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), ownerA, missing, opts()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      deleteTenantDocument(adminCtx(IDS.tenantA), admin, missing, opts()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      replaceTenantDocument(
        adminCtx(IDS.tenantA),
        admin,
        missing,
        meta,
        pdf(),
        opts(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), ownerA, "not-a-uuid", opts()),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });
  it("a deleted document is hidden from lists and refused by URL, and cannot be deleted twice", async () => {
    const a = await upload(IDS.tenantA);
    await deleteTenantDocument(adminCtx(IDS.tenantA), admin, a.id, opts());
    expect(
      (await listTenantDocuments(ctx.ownerA(), ownerA, { db })).map(
        (d) => d.id,
      ),
    ).not.toContain(a.id);
    expect(
      (
        await listAdminTenantDocuments(adminCtx(IDS.tenantA), admin, { db })
      ).map((d) => d.id),
    ).not.toContain(a.id);
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), ownerA, a.id, opts()),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      deleteTenantDocument(adminCtx(IDS.tenantA), admin, a.id, opts()),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("a replaced document’s old id is refused and the new id opens", async () => {
    const a = await upload(IDS.tenantA, "old");
    const n = await replaceTenantDocument(
      adminCtx(IDS.tenantA),
      admin,
      a.id,
      meta,
      pdf("new"),
      opts(),
    );
    await expect(
      getTenantDocumentUrl(ctx.ownerA(), ownerA, a.id, opts()),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    const { url } = await getTenantDocumentUrl(
      ctx.ownerA(),
      ownerA,
      n.id,
      opts(),
    );
    expect(storage.fetchSigned(url)?.body).toEqual(pdf("new"));
    await expect(
      replaceTenantDocument(
        adminCtx(IDS.tenantA),
        admin,
        a.id,
        meta,
        pdf(),
        opts(),
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("signed URLs expire (fake clock)", async () => {
    let now = new Date("2026-01-01T00:00:00Z");
    storage = new FakeStorage(() => now);
    const a = await upload(IDS.tenantA);
    const { url } = await getTenantDocumentUrl(
      ctx.ownerA(),
      ownerA,
      a.id,
      opts(),
    );
    expect(storage.fetchSigned(url)).not.toBeNull();
    now = new Date("2026-01-02T00:00:00Z");
    expect(storage.fetchSigned(url)).toBeNull();
  });
  it("removes the stored object when the database insert fails", async () => {
    const bad = { ...opts(), db: createDb(tdb.app) };
    const spy = vi.spyOn(storage, "put");
    await tdb.admin`alter table tenant_documents add constraint kos171_fail check (false) not valid`;
    try {
      await expect(
        uploadTenantDocument(adminCtx(IDS.tenantA), admin, meta, pdf(), bad),
      ).rejects.toBeTruthy();
    } finally {
      await tdb.admin`alter table tenant_documents drop constraint kos171_fail`;
    }
    expect(spy).toHaveBeenCalled();
    expect(await storage.list("")).toHaveLength(0);
  });
});
