import { and, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import {
  getStorage,
  keyBelongsToTenant,
  type StorageAdapter,
} from "../adapters/storage";
import { audit } from "../audit";
import { getWorkerDb, type Db, type Tx } from "../db/client";
import { readFormIpRetentionDays } from "../env";
import {
  calls,
  emailClicks,
  importBatches,
  messages,
  tenantRecordingPolicy,
  tenants,
} from "../db/schema";
import { registerWorker, scheduleRecurring } from "../jobs";
import { purgeFormFiles } from "../forms/files";
import { listRetentionTenants } from "../schedules";
import { withSystem, withTenant } from "../tenancy";

export const RETENTION_CRON = "30 4 * * *";
const DAY_MS = 86_400_000;

export function retentionCutoffs(now: Date) {
  const messagesBefore = new Date(now);
  messagesBefore.setUTCMonth(messagesBefore.getUTCMonth() - 24);
  const consentsBefore = new Date(now);
  consentsBefore.setUTCMonth(consentsBefore.getUTCMonth() - 60);
  // SPEC-6-05 section 9: email link clicks are kept 13 months.
  const emailClicksBefore = new Date(now);
  emailClicksBefore.setUTCMonth(emailClicksBefore.getUTCMonth() - 13);
  return {
    messagesBefore,
    consentsBefore,
    emailClicksBefore,
    importsBefore: new Date(now.getTime() - 30 * DAY_MS),
    webhooksBefore: new Date(now.getTime() - 30 * DAY_MS),
  };
}

export type RetentionCounts = {
  callsCleared: number;
  /** SPEC-1-10-A6: recordings cleared early by the client's own recording retention days. */
  recordingsCleared: number;
  messagesDeleted: number;
  consentsDeleted: number;
  importFilesDeleted: number;
  /** SPEC-5-03-A12: form submission IPs past FORM_SUBMISSION_IP_RETENTION_DAYS. */
  submissionIpsCleared: number;
  /** SPEC-5-06-A11: form files past purge_after, and orphans, removed and kept as tombstones. */
  formFilesPurged: number;
  /** SPEC-6-05 section 9: email link clicks older than 13 months. */
  emailClicksDeleted: number;
  webhookPayloadsCleared: number;
};

async function purgeTenant(
  tenantId: string,
  now: Date,
  opts: { db?: Db },
): Promise<Omit<RetentionCounts, "webhookPayloadsCleared">> {
  const cutoff = retentionCutoffs(now);
  const db = opts.db ?? getWorkerDb();
  return withTenant(
    { tenantId, role: "system" },
    async (tx) => {
      // SPEC-7-08 section 13 (S1-22): a tenant under legal hold keeps everything, so the purge
      // does nothing for it until the hold is lifted.
      const [held] = await tx
        .select({ legalHoldAt: tenants.legalHoldAt })
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .limit(1);
      if (held?.legalHoldAt) {
        return {
          callsCleared: 0,
          recordingsCleared: 0,
          messagesDeleted: 0,
          consentsDeleted: 0,
          importFilesDeleted: 0,
          submissionIpsCleared: 0,
          formFilesPurged: 0,
          emailClicksDeleted: 0,
        };
      }
      const dueCalls = await tx
        .select({
          id: calls.id,
          recordingKey: calls.recordingKey,
        })
        .from(calls)
        .where(
          and(
            isNotNull(calls.purgeAfter),
            lt(calls.purgeAfter, now.toISOString()),
            or(
              isNotNull(calls.recordingKey),
              isNotNull(calls.recordingProviderUrl),
              isNotNull(calls.transcript),
              isNotNull(calls.transcriptSegments),
            ),
          ),
        );
      let storage: StorageAdapter | null = null;
      const removeKey = async (key: string | null) => {
        if (!key || !keyBelongsToTenant(tenantId, key)) return;
        storage ??= getStorage();
        await storage.remove(key);
      };
      for (const call of dueCalls) await removeKey(call.recordingKey);
      if (dueCalls.length) {
        await tx
          .update(calls)
          .set({
            recordingKey: null,
            recordingProviderUrl: null,
            transcript: null,
            transcriptSegments: null,
            updatedAt: now.toISOString(),
          })
          .where(
            and(
              isNotNull(calls.purgeAfter),
              lt(calls.purgeAfter, now.toISOString()),
            ),
          );
      }

      // SPEC-1-10-A6: a client with a recording policy keeps recordings only for its own number of
      // days. The transcript and the call row keep the normal window above. No policy row means the
      // client has chosen nothing yet, and only the window above applies.
      const [policy] = await tx
        .select({ days: tenantRecordingPolicy.recordingRetentionDays })
        .from(tenantRecordingPolicy)
        .limit(1);
      let recordingsCleared = 0;
      if (policy) {
        const before = new Date(
          now.getTime() - policy.days * DAY_MS,
        ).toISOString();
        const old = and(
          lt(sql`coalesce(${calls.endedAt}, ${calls.startedAt})`, before),
          or(
            isNotNull(calls.recordingKey),
            isNotNull(calls.recordingProviderUrl),
          ),
        );
        const dueRecordings = await tx
          .select({ id: calls.id, recordingKey: calls.recordingKey })
          .from(calls)
          .where(old);
        for (const call of dueRecordings) await removeKey(call.recordingKey);
        if (dueRecordings.length) {
          await tx
            .update(calls)
            .set({
              recordingKey: null,
              recordingProviderUrl: null,
              recordingDeletedAt: now.toISOString(),
              updatedAt: now.toISOString(),
            })
            .where(old);
        }
        recordingsCleared = dueRecordings.length;
      }

      const removedMessages = await tx
        .delete(messages)
        .where(lt(messages.createdAt, cutoff.messagesBefore.toISOString()))
        .returning({ id: messages.id });

      const consentRows = await tx.execute<{ purge_expired_consents: number }>(
        sql`select purge_expired_consents(${tenantId}::uuid, ${cutoff.consentsBefore.toISOString()}::timestamptz)`,
      );
      const consentsDeleted = Number(
        consentRows[0]?.purge_expired_consents ?? 0,
      );

      const dueFiles = await tx
        .select({ id: importBatches.id, fileKey: importBatches.fileKey })
        .from(importBatches)
        .where(
          and(
            isNotNull(importBatches.committedAt),
            lt(importBatches.committedAt, cutoff.importsBefore.toISOString()),
            isNotNull(importBatches.fileKey),
          ),
        );
      for (const file of dueFiles) await removeKey(file.fileKey);
      if (dueFiles.length) {
        await tx
          .update(importBatches)
          .set({ fileKey: null })
          .where(
            and(
              isNotNull(importBatches.committedAt),
              lt(importBatches.committedAt, cutoff.importsBefore.toISOString()),
              isNotNull(importBatches.fileKey),
            ),
          );
      }

      const submissionIpsCleared = await purgeSubmissionIps(tx, now);
      const formFilesPurged = await purgeFormFiles(
        tx,
        tenantId,
        now,
        () => (storage ??= getStorage()),
      );

      const removedClicks = await tx
        .delete(emailClicks)
        .where(
          lt(emailClicks.clickedAt, cutoff.emailClicksBefore.toISOString()),
        )
        .returning({ id: emailClicks.id });

      const counts = {
        callsCleared: dueCalls.length,
        recordingsCleared,
        messagesDeleted: removedMessages.length,
        consentsDeleted,
        importFilesDeleted: dueFiles.length,
        submissionIpsCleared,
        formFilesPurged,
        emailClicksDeleted: removedClicks.length,
      };
      if (Object.values(counts).some((count) => count > 0)) {
        await audit(tx, {
          action: "retention.purge",
          entity: "tenant",
          entityId: tenantId,
          after: counts,
        });
      }
      return counts;
    },
    { db },
  );
}

/**
 * SPEC-5-03 section 3. A form submission keeps the visitor's IP as evidence for
 * FORM_SUBMISSION_IP_RETENTION_DAYS, then loses it, unless a consent row still rests on that
 * submission: a hosted-form consent of the same contact, form version and IP. Consent evidence has its
 * own retention (OQ-5-05), so the IP stays as long as that row does.
 */
export async function purgeSubmissionIps(tx: Tx, now: Date): Promise<number> {
  const before = new Date(now.getTime() - readFormIpRetentionDays() * DAY_MS);
  const rows = await tx.execute<{ n: number }>(sql`
    with cleared as (
      update form_submissions s set ip = null
       where s.ip is not null
         and s.created_at < ${before.toISOString()}::timestamptz
         and not exists (
           select 1 from consents c
            where c.source = 'portal_form'
              and c.contact_id = s.contact_id
              and c.form_version_id = s.form_version_id
              and c.ip = s.ip)
      returning 1)
    select count(*)::int as n from cleared`);
  return Number(rows[0]?.n ?? 0);
}

async function purgeWebhookPayloads(
  now: Date,
  opts: { db?: Db },
): Promise<number> {
  const cutoff = retentionCutoffs(now).webhooksBefore.toISOString();
  const db = opts.db ?? getWorkerDb();
  return withSystem(
    async (tx) => {
      const rows = await tx.execute<{ n: number }>(sql`
      with updated as (
        update webhook_events
        set payload = '{}'::jsonb,
            processed_at = coalesce(processed_at, now()),
            last_error = case when processed_at is null then 'retention_purged' else last_error end
        where received_at < ${cutoff}::timestamptz
          and payload <> '{}'::jsonb
        returning 1
      )
      select count(*)::int as n from updated
    `);
      const cleared = Number(rows[0]?.n ?? 0);
      if (cleared > 0) {
        await audit(tx, {
          action: "retention.webhook_payload",
          entity: "webhook_event",
          after: { cleared },
        });
      }
      return cleared;
    },
    { db },
  );
}

/** Idempotent. A second run in the same window finds nothing left to clear. */
export async function runRetentionPurge(
  opts: { db?: Db; now?: Date } = {},
): Promise<RetentionCounts> {
  const now = opts.now ?? new Date();
  const totals: RetentionCounts = {
    callsCleared: 0,
    recordingsCleared: 0,
    messagesDeleted: 0,
    consentsDeleted: 0,
    importFilesDeleted: 0,
    submissionIpsCleared: 0,
    formFilesPurged: 0,
    emailClicksDeleted: 0,
    webhookPayloadsCleared: 0,
  };
  for (const tenant of await listRetentionTenants(opts)) {
    const counts = await purgeTenant(tenant.tenantId, now, opts);
    totals.callsCleared += counts.callsCleared;
    totals.recordingsCleared += counts.recordingsCleared;
    totals.messagesDeleted += counts.messagesDeleted;
    totals.consentsDeleted += counts.consentsDeleted;
    totals.importFilesDeleted += counts.importFilesDeleted;
    totals.submissionIpsCleared += counts.submissionIpsCleared;
    totals.formFilesPurged += counts.formFilesPurged;
    totals.emailClicksDeleted += counts.emailClicksDeleted;
  }
  totals.webhookPayloadsCleared = await purgeWebhookPayloads(now, opts);
  return totals;
}

export async function registerRetentionWorker(): Promise<void> {
  await registerWorker("retention.purge", async () => {
    await runRetentionPurge();
  });
}

export async function scheduleRetentionPurge(): Promise<void> {
  await scheduleRecurring(
    "worker",
    "retention.purge",
    RETENTION_CRON,
    {},
    "retention-purge-daily",
  );
}
