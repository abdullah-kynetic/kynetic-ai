import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeStorage } from "@/server/adapters/storage/fake";
import { setStorage } from "@/server/adapters/storage";
import {
  countExportRows,
  runTenantExport,
  countCsvRecords,
} from "@/server/admin/tenant-export";
import { createDb, type Db } from "@/server/db/client";
import { runRetentionPurge } from "@/server/retention/purge";
import { createTestDatabase, type TestDatabase } from "../helpers/db";
import { IDS, seedTwoTenants } from "../helpers/fixtures";

let tdb: TestDatabase;
let worker: Db;
const storage = new FakeStorage();

beforeAll(async () => {
  tdb = await createTestDatabase({ jobs: true });
  await seedTwoTenants(tdb.admin);
  worker = createDb(tdb.worker);
  setStorage(storage);
  await tdb.admin`
    insert into consents (tenant_id, contact_id, channel, kind, source, captured_text, wording_version, captured_at, revoked_at)
    select tenant_id, id, 'sms', 'express_written', 'form', 'I agree to texts', 'v7', now(), null
    from contacts where tenant_id = ${IDS.tenantA} limit 1`;
  await tdb.admin`
    insert into consents (tenant_id, contact_id, channel, kind, source, captured_at, revoked_at)
    select tenant_id, id, 'email', 'opt_out', 'email_link', now() - interval '2 days', now() - interval '1 day'
    from contacts where tenant_id = ${IDS.tenantA} limit 1`;
  await tdb.admin`
    insert into tenant_documents (tenant_id, kind, title, file_key)
    values (${IDS.tenantA}, 'agreement', 'Signed agreement', ${`${IDS.tenantA}/docs/a.pdf`})`;
  await tdb.admin`
    insert into tenant_documents (tenant_id, kind, title, file_key)
    values (${IDS.tenantB}, 'agreement', 'Other client agreement', ${`${IDS.tenantB}/docs/b.pdf`})`;
});
afterAll(async () => {
  await tdb?.drop();
});

async function exportFor(tenantId: string) {
  const [row] = await tdb.admin`
    insert into tenant_exports (tenant_id, storage_key) values (${tenantId}, ${`${tenantId}/exports/s122.zip`})
    returning id, storage_key`;
  await runTenantExport(
    { tenantId, exportId: row.id },
    { db: worker, storage },
  );
  const [saved] =
    await tdb.admin`select status from tenant_exports where id = ${row.id}`;
  const file = await storage.get(row.storage_key);
  return {
    status: saved.status as string,
    text: new TextDecoder().decode(file?.body ?? new Uint8Array()),
  };
}

describe("SPEC-7-11 offboarding export", () => {
  it("SPEC-7-11-A1 exports consents, a file list and a manifest with row counts", async () => {
    const out = await exportFor(IDS.tenantA);
    expect(out.status).toBe("ready");
    for (const name of [
      "consents.csv",
      "files.csv",
      "manifest.json",
      "messages.csv",
      "calls.csv",
    ])
      expect(out.text).toContain(name);
    expect(out.text).toContain("Signed agreement");
    expect(out.text).not.toContain("a.pdf\u0000");
    const counts = await countExportRows(IDS.tenantA, worker);
    const manifest = out.text.slice(out.text.indexOf('{\n  "tenantId"'));
    const parsed = JSON.parse(manifest.slice(0, manifest.indexOf("\n}") + 2));
    expect(parsed.rowCounts).toEqual(counts);
    const [direct] =
      await tdb.admin`select count(*)::int as n from consents where tenant_id = ${IDS.tenantA}`;
    expect(counts["consents.csv"]).toBe(direct.n);
    expect(counts["consents.csv"]).toBeGreaterThanOrEqual(2);
    expect(counts["files.csv"]).toBeGreaterThanOrEqual(1);
  });

  it("SPEC-7-11-A3 keeps revoked consent rows with wording version and revoked time", async () => {
    const out = await exportFor(IDS.tenantA);
    expect(out.text).toContain("I agree to texts");
    expect(out.text).toContain('"v7"');
    expect(out.text).toContain('"opt_out"');
  });

  it("SPEC-7-11-A4 holds nothing of the other client", async () => {
    const out = await exportFor(IDS.tenantA);
    expect(out.text).not.toContain("Other client agreement");
    expect(out.text).not.toContain("Contact b");
  });

  it("SPEC-7-11-A2 marks the export failed when a row count does not match the database", async () => {
    const [row] = await tdb.admin`
      insert into tenant_exports (tenant_id, storage_key) values (${IDS.tenantA}, ${`${IDS.tenantA}/exports/bad.zip`})
      returning id`;
    // A cell with an embedded newline and quote must still count as one record.
    expect(countCsvRecords('"a","b"\n"x\ny""z","1"\n')).toBe(1);
    const lying = async (tenantId: string, db: Db) => {
      const real = await countExportRows(tenantId, db);
      return { ...real, "consents.csv": real["consents.csv"] + 1 };
    };
    await expect(
      runTenantExport(
        { tenantId: IDS.tenantA, exportId: row.id },
        { db: worker, storage, countRows: lying },
      ),
    ).rejects.toThrow(/mismatch/);
    const [saved] =
      await tdb.admin`select status from tenant_exports where id = ${row.id}`;
    expect(saved.status).toBe("failed");
  });
});

describe("SPEC-7-11 retention legal hold", () => {
  it("SPEC-7-11-A5 skips a client under legal hold and purges once it is lifted", async () => {
    await tdb.admin`
      insert into messages (tenant_id, contact_id, channel, direction, actor_type, from_address, to_address, body, status, created_at)
      select tenant_id, id, 'sms', 'outbound', 'alex', '+15555550100', '+15555550101', 'held body', 'sent', '2024-01-01T00:00:00Z'
      from contacts where tenant_id = ${IDS.tenantA} limit 1`;
    await tdb.admin`update tenants set legal_hold_at = now() where id = ${IDS.tenantA}`;
    const now = new Date("2026-11-10T12:00:00Z");
    const held = await runRetentionPurge({ db: worker, now });
    const [still] =
      await tdb.admin`select count(*)::int as n from messages where tenant_id = ${IDS.tenantA} and body = 'held body'`;
    expect(still.n).toBe(1);
    expect(held.messagesDeleted).toBe(0);
    await tdb.admin`update tenants set legal_hold_at = null where id = ${IDS.tenantA}`;
    const freed = await runRetentionPurge({ db: worker, now });
    const [gone] =
      await tdb.admin`select count(*)::int as n from messages where tenant_id = ${IDS.tenantA} and body = 'held body'`;
    expect(gone.n).toBe(0);
    expect(freed.messagesDeleted).toBe(1);
  });
});
