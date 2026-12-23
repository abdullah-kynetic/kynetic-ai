import { eq, sql } from "drizzle-orm";
import {
  getStorage,
  mintSignedUrl,
  type StorageAdapter,
} from "../adapters/storage";
import { audit } from "../audit";
import { getWorkerDb, type Db } from "../db/client";
import {
  activities,
  appointments,
  calls,
  companies,
  consents,
  contacts,
  deals,
  messages,
  notes,
  tasks,
  tenantDocuments,
  tenantExports,
} from "../db/schema";
import { AppError } from "../errors";
import { registerWorker } from "../jobs";
import { asTenantAdmin } from "./tenant-admin";
import { zipStored } from "./csv-zip";
import { neutralizeCsvCell } from "../contacts/export";
import { withTenant } from "../tenancy";
import type { StaffCaller } from "./users";

export type TenantExportJob = { tenantId: string; exportId: string };

function csv(headers: string[], rows: unknown[][]): string {
  const lines = [headers.map((header) => neutralizeCsvCell(header)).join(",")];
  for (const row of rows)
    lines.push(row.map((cell) => neutralizeCsvCell(cell)).join(","));
  return `${lines.join("\n")}\n`;
}

/** Tables in the export and the file each one lands in. */
export const EXPORT_TABLES = {
  "contacts.csv": "contacts",
  "companies.csv": "companies",
  "deals.csv": "deals",
  "notes.csv": "notes",
  "tasks.csv": "tasks",
  "appointments.csv": "appointments",
  "activities.csv": "activities",
  "calls.csv": "calls",
  "messages.csv": "messages",
  "consents.csv": "consents",
  "files.csv": "tenant_documents",
} as const;

/** Independent row counts straight from the database, used to verify the export (S1-22). */
export async function countExportRows(
  tenantId: string,
  db: Db,
): Promise<Record<string, number>> {
  return withTenant(
    { tenantId, role: "system" },
    async (tx) => {
      const out: Record<string, number> = {};
      for (const [file, table] of Object.entries(EXPORT_TABLES)) {
        const rows = await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from ${sql.identifier(table)} where tenant_id = ${tenantId}::uuid`,
        );
        out[file] = Number(rows[0]?.n ?? 0);
      }
      return out;
    },
    { db },
  );
}

async function tableCsv(
  tenantId: string,
  db: Db,
): Promise<{ name: string; body: string }[]> {
  return withTenant(
    { tenantId, role: "system" },
    async (tx) => {
      const contactRows = await tx
        .select({
          id: contacts.id,
          firstName: contacts.firstName,
          lastName: contacts.lastName,
          phone: contacts.primaryPhoneE164,
          email: contacts.primaryEmail,
          status: contacts.status,
          source: contacts.source,
          createdAt: contacts.createdAt,
        })
        .from(contacts)
        .where(eq(contacts.tenantId, tenantId));
      const companyRows = await tx
        .select({
          id: companies.id,
          name: companies.name,
          phone: companies.phoneE164,
          website: companies.website,
        })
        .from(companies)
        .where(eq(companies.tenantId, tenantId));
      const dealRows = await tx
        .select({
          id: deals.id,
          title: deals.title,
          valueCents: deals.valueCents,
          stageId: deals.stageId,
          wonAt: deals.wonAt,
          createdAt: deals.createdAt,
        })
        .from(deals)
        .where(eq(deals.tenantId, tenantId));
      const noteRows = await tx
        .select({
          id: notes.id,
          body: notes.bodyText,
          contactId: notes.contactId,
          createdAt: notes.createdAt,
        })
        .from(notes)
        .where(eq(notes.tenantId, tenantId));
      const taskRows = await tx
        .select({
          id: tasks.id,
          title: tasks.title,
          dueAt: tasks.dueAt,
          contactId: tasks.contactId,
          completedAt: tasks.completedAt,
        })
        .from(tasks)
        .where(eq(tasks.tenantId, tenantId));
      const appointmentRows = await tx
        .select({
          id: appointments.id,
          contactId: appointments.contactId,
          startsAt: appointments.startsAt,
          endsAt: appointments.endsAt,
          status: appointments.status,
          bookedBy: appointments.bookedBy,
        })
        .from(appointments)
        .where(eq(appointments.tenantId, tenantId));
      const activityRows = await tx
        .select({
          id: activities.id,
          type: activities.type,
          summary: activities.summary,
          occurredAt: activities.occurredAt,
          contactId: activities.contactId,
        })
        .from(activities)
        .where(eq(activities.tenantId, tenantId));
      const callRows = await tx
        .select({
          id: calls.id,
          contactId: calls.contactId,
          direction: calls.direction,
          startedAt: calls.startedAt,
          endedAt: calls.endedAt,
          durationS: calls.durationS,
          outcome: calls.outcome,
          costCents: calls.costCents,
        })
        .from(calls)
        .where(eq(calls.tenantId, tenantId));
      const messageRows = await tx
        .select({
          id: messages.id,
          contactId: messages.contactId,
          channel: messages.channel,
          direction: messages.direction,
          status: messages.status,
          sentAt: messages.sentAt,
          subject: messages.subject,
          body: messages.body,
        })
        .from(messages)
        .where(eq(messages.tenantId, tenantId));
      const consentRows = await tx
        .select({
          id: consents.id,
          contactId: consents.contactId,
          channel: consents.channel,
          kind: consents.kind,
          source: consents.source,
          capturedText: consents.capturedText,
          wordingVersion: consents.wordingVersion,
          capturedAt: consents.capturedAt,
          revokedAt: consents.revokedAt,
        })
        .from(consents)
        .where(eq(consents.tenantId, tenantId));
      // File list only: names and keys, never the file bytes.
      const fileRows = await tx
        .select({
          id: tenantDocuments.id,
          kind: tenantDocuments.kind,
          title: tenantDocuments.title,
          fileKey: tenantDocuments.fileKey,
          createdAt: tenantDocuments.createdAt,
          deletedAt: tenantDocuments.deletedAt,
        })
        .from(tenantDocuments)
        .where(eq(tenantDocuments.tenantId, tenantId));
      const pack = (
        name: string,
        headers: string[],
        source: Record<string, unknown>[],
      ) => ({
        name,
        body: csv(
          headers,
          source.map((row) => headers.map((header) => row[header])),
        ),
      });
      return [
        pack(
          "contacts.csv",
          [
            "id",
            "firstName",
            "lastName",
            "phone",
            "email",
            "status",
            "source",
            "createdAt",
          ],
          contactRows,
        ),
        pack("companies.csv", ["id", "name", "phone", "website"], companyRows),
        pack(
          "deals.csv",
          ["id", "title", "valueCents", "stageId", "wonAt", "createdAt"],
          dealRows,
        ),
        pack("notes.csv", ["id", "body", "contactId", "createdAt"], noteRows),
        pack(
          "tasks.csv",
          ["id", "title", "dueAt", "contactId", "completedAt"],
          taskRows,
        ),
        pack(
          "appointments.csv",
          ["id", "contactId", "startsAt", "endsAt", "status", "bookedBy"],
          appointmentRows,
        ),
        pack(
          "activities.csv",
          ["id", "type", "summary", "occurredAt", "contactId"],
          activityRows,
        ),
        pack(
          "calls.csv",
          [
            "id",
            "contactId",
            "direction",
            "startedAt",
            "endedAt",
            "durationS",
            "outcome",
            "costCents",
          ],
          callRows,
        ),
        pack(
          "messages.csv",
          [
            "id",
            "contactId",
            "channel",
            "direction",
            "status",
            "sentAt",
            "subject",
            "body",
          ],
          messageRows,
        ),
        pack(
          "consents.csv",
          [
            "id",
            "contactId",
            "channel",
            "kind",
            "source",
            "capturedText",
            "wordingVersion",
            "capturedAt",
            "revokedAt",
          ],
          consentRows,
        ),
        pack(
          "files.csv",
          ["id", "kind", "title", "fileKey", "createdAt", "deletedAt"],
          fileRows,
        ),
      ];
    },
    { db },
  );
}

/** Counts data records in CSV text produced by csv(): quotes may hold commas and newlines. */
export function countCsvRecords(text: string): number {
  let rows = 0;
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === "\n" && !inQuotes) rows += 1;
  }
  return Math.max(rows - 1, 0);
}

export async function runTenantExport(
  job: TenantExportJob,
  opts: {
    db?: Db;
    storage?: StorageAdapter;
    /** Test seam: replaces the independent database count. */
    countRows?: typeof countExportRows;
  } = {},
) {
  const db = opts.db ?? getWorkerDb();
  const storage = opts.storage ?? getStorage();
  try {
    const files = await tableCsv(job.tenantId, db);
    // S1-22: the export must match the database row for row before it is marked ready.
    const expected = await (opts.countRows ?? countExportRows)(
      job.tenantId,
      db,
    );
    const exported: Record<string, number> = {};
    for (const file of files) exported[file.name] = countCsvRecords(file.body);
    const mismatched = Object.keys(expected).filter(
      (name) => expected[name] !== exported[name],
    );
    if (mismatched.length)
      throw new Error(`export row count mismatch: ${mismatched.join(", ")}`);
    files.push({
      name: "manifest.json",
      body: `${JSON.stringify({ tenantId: job.tenantId, rowCounts: exported }, null, 2)}\n`,
    });
    const body = zipStored(files);
    const [row] = await withTenant(
      { tenantId: job.tenantId, role: "system" },
      (tx) =>
        tx
          .select({ storageKey: tenantExports.storageKey })
          .from(tenantExports)
          .where(eq(tenantExports.id, job.exportId))
          .limit(1),
      { db },
    );
    if (!row) throw new Error("export row missing");
    await storage.put(row.storageKey, body, { contentType: "application/zip" });
    await withTenant(
      { tenantId: job.tenantId, role: "system" },
      (tx) =>
        tx
          .update(tenantExports)
          .set({
            status: "ready",
            byteSize: body.byteLength,
            readyAt: new Date().toISOString(),
            error: null,
          })
          .where(eq(tenantExports.id, job.exportId)),
      { db },
    );
  } catch (error) {
    await withTenant(
      { tenantId: job.tenantId, role: "system" },
      (tx) =>
        tx
          .update(tenantExports)
          .set({ status: "failed", error: "Export failed" })
          .where(eq(tenantExports.id, job.exportId)),
      { db },
    ).catch(() => undefined);
    throw error;
  }
}

export async function registerTenantExportWorker(): Promise<void> {
  await registerWorker<TenantExportJob>("tenant.export", async (job) => {
    await runTenantExport(job);
  });
}

export async function signedTenantExportUrl(
  caller: StaffCaller,
  tenantId: string,
  exportId: string,
  opts: { db?: Db; storage?: StorageAdapter } = {},
) {
  return asTenantAdmin(caller, tenantId, { db: opts.db }, async (tx) => {
    const [row] = await tx
      .select({
        storageKey: tenantExports.storageKey,
        status: tenantExports.status,
      })
      .from(tenantExports)
      .where(eq(tenantExports.id, exportId))
      .limit(1);
    if (!row || row.status !== "ready") throw new AppError("NOT_FOUND");
    await audit(tx, {
      action: "tenant.export_download",
      entity: "tenant_export",
      entityId: exportId,
    });
    const storage = opts.storage ?? getStorage();
    return mintSignedUrl(storage, tenantId, row.storageKey);
  });
}
