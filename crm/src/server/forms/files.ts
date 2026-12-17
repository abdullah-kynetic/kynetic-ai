import { createHash, randomUUID } from 'node:crypto';
import { and, count, eq, gte, isNotNull, isNull, lt, or, sum } from 'drizzle-orm';
import { getScanner, type ScanAdapter } from '../adapters/scanner';
import {
  getStorage,
  keyBelongsToTenant,
  SIGNED_URL_TTL_S,
  mintSignedUrl,
  tenantKey,
  type StorageAdapter
} from '../adapters/storage';
import { audit } from '../audit';
import { authorize, type Actor } from '../auth';
import { getWorkerDb, type Db, type Tx } from '../db/client';
import { formFiles, notifications } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { enqueue } from '../jobs';
import { notify } from '../notifications';
import { withTenant, type TenantContextInput } from '../tenancy';
import { isVisible, type FieldErrors, type FormDefinition, type FormField } from './definition';
import {
  detectFileType,
  EXTENSION_FOR,
  extensionMatches,
  MAX_FILE_BYTES,
  MAX_FILES_PER_SUBMISSION,
  MAX_SUBMISSION_FILE_BYTES,
  ORPHAN_AFTER_MS,
  sanitizeFileName,
  STORAGE_WARN_RATIO,
  type FileType
} from './upload-limits';

// SPEC-5-06. A file from a form is a stranger's input: checked by its bytes, stored under a key we
// build, shown only through a five-minute link once it is clean, and deleted on a schedule.

const DAY_MS = 86_400_000;

/** FORM_UPLOADS_ENABLED is off: file parts are refused, forms without files still work (A12). */
export class UploadsPausedError extends Error {
  constructor() {
    super('Form uploads are paused');
  }
}

export type UploadedFile = { fieldKey: string; name: string; bytes: Uint8Array };
export type CheckedFile = UploadedFile & { type: FileType; sha256: string; field: FormField };

export function uploadsEnabled(): boolean {
  return getEnv().FORM_UPLOADS_ENABLED;
}

/**
 * Checks every attached file before anything is stored (A1, A2, A4). `values` are the cleaned answers,
 * used only to decide which file fields are visible. Errors are keyed by field, `_files` for the whole
 * submission.
 */
export function checkUploads(
  def: FormDefinition,
  files: UploadedFile[],
  values: Record<string, string | string[]>
): { checked: CheckedFile[]; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const add = (k: string, m: string) => {
    const list = (errors[k] ??= []);
    if (!list.includes(m)) list.push(m);
  };
  const fields = new Map(def.fields.map((f) => [f.key, f]));
  const perField = new Map<string, number>();
  const checked: CheckedFile[] = [];
  let total = 0;
  for (const file of files) {
    const field = fields.get(file.fieldKey);
    if (!field || field.type !== 'file') {
      add(file.fieldKey, 'unknown_field');
      continue;
    }
    if (!isVisible(def, field, values)) {
      add(field.key, 'hidden_field');
      continue;
    }
    perField.set(field.key, (perField.get(field.key) ?? 0) + 1);
    total += file.bytes.byteLength;
    if (file.bytes.byteLength === 0) {
      add(field.key, 'file_empty');
      continue;
    }
    if (file.bytes.byteLength > MAX_FILE_BYTES) {
      add(field.key, 'file_too_large');
      continue;
    }
    const type = detectFileType(file.bytes);
    if (
      !type ||
      (type === 'application/pdf' && !field.allowPdf) ||
      !extensionMatches(file.name, type)
    ) {
      add(field.key, 'file_type_blocked');
      continue;
    }
    checked.push({
      ...file,
      field,
      type,
      sha256: createHash('sha256').update(file.bytes).digest('hex')
    });
  }
  for (const [key, n] of perField) {
    const max = Math.min(
      fields.get(key)?.maxFiles ?? MAX_FILES_PER_SUBMISSION,
      MAX_FILES_PER_SUBMISSION
    );
    if (n > max) add(key, 'too_many_files');
  }
  if (files.length > MAX_FILES_PER_SUBMISSION) add('_files', 'too_many_files');
  if (total > MAX_SUBMISSION_FILE_BYTES) add('_files', 'files_too_large');
  return { checked, errors };
}

/** Bytes the business keeps in form files now (purged tombstones count nothing). */
async function storageUsed(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ n: sum(formFiles.sizeBytes) })
    .from(formFiles)
    .where(isNull(formFiles.purgedAt));
  return Number(row?.n ?? 0);
}

/** One notification with this title per UTC day, so a busy form does not flood the owner. */
async function notifyOncePerDay(
  tx: Tx,
  now: Date,
  input: { title: string; body: string; link: string }
): Promise<void> {
  const day = new Date(now);
  day.setUTCHours(0, 0, 0, 0);
  const [already] = await tx
    .select({ n: count() })
    .from(notifications)
    .where(
      and(eq(notifications.title, input.title), gte(notifications.createdAt, day.toISOString()))
    );
  if (already?.n) return;
  await notify(tx, { type: 'action_needed', ...input });
}

const STORAGE_FULL_TITLE = 'Form uploads are paused: storage is full';
const STORAGE_WARN_TITLE = 'Form file storage is over 80 percent';

/**
 * A13. Refuses the upload when it would take the business past its storage cap, and tells the owner.
 * Runs in its own transaction so the notification stays even though the submission is refused.
 */
export async function checkStorageCap(
  tenantId: string,
  incomingBytes: number,
  opts: { db?: Db; now?: Date }
): Promise<void> {
  const cap = getEnv().FORM_TENANT_STORAGE_CAP_BYTES;
  const now = opts.now ?? new Date();
  const full = await withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const used = await storageUsed(tx);
      if (used + incomingBytes > cap) {
        await notifyOncePerDay(tx, now, {
          title: STORAGE_FULL_TITLE,
          body: 'Visitors cannot attach files to your forms until older files are deleted or Kynetic raises the limit. Forms without files still work.',
          link: '/forms'
        });
        return true;
      }
      if (used + incomingBytes > cap * STORAGE_WARN_RATIO)
        await notifyOncePerDay(tx, now, {
          title: STORAGE_WARN_TITLE,
          body: 'Files attached to your forms are close to the storage limit. At the limit, new files are refused.',
          link: '/forms'
        });
      return false;
    },
    { db: opts.db }
  );
  if (full) throw new AppError('VALIDATION_FAILED', { fieldErrors: { _files: ['storage_full'] } });
}

export type StoredFiles = { ids: string[]; keys: string[] };

/**
 * Stores checked files for a submission that was just inserted in `tx` (A3). The key is built from
 * ids only; the visitor's file name is never part of it. If anything fails, objects already written
 * are removed before the error goes on, so an interrupted save leaves nothing behind (A5).
 */
export async function storeFormFiles(
  tx: Tx,
  input: {
    tenantId: string;
    formId: string;
    submissionId: string;
    files: Array<CheckedFile & { id: string }>;
    now: Date;
  },
  storage: StorageAdapter = getStorage()
): Promise<StoredFiles> {
  const env = getEnv();
  const purgeAfter = new Date(input.now.getTime() + env.FORM_FILE_RETENTION_DAYS * DAY_MS);
  const scanning = env.FORM_SCANNER !== 'off';
  const written: string[] = [];
  try {
    for (const file of input.files) {
      const key = formFileKey(input.tenantId, input.formId, file.id, file.type);
      await storage.put(key, file.bytes, { contentType: file.type });
      written.push(key);
      await tx.insert(formFiles).values({
        id: file.id,
        tenantId: input.tenantId,
        formId: input.formId,
        submissionId: input.submissionId,
        fieldKey: file.field.key,
        storageKey: key,
        originalName: sanitizeFileName(file.name),
        detectedType: file.type,
        sizeBytes: file.bytes.byteLength,
        sha256: file.sha256,
        // With no scanner only images and PDFs get this far, and they are marked as not scanned.
        scanStatus: scanning ? 'pending' : 'skipped',
        createdAt: input.now.toISOString(),
        purgeAfter: purgeAfter.toISOString()
      });
      if (scanning)
        await enqueue(
          'formfile.scan',
          { tenantId: input.tenantId, fileId: file.id },
          { tx, singletonKey: file.id }
        );
    }
  } catch (error) {
    await Promise.all(written.map((key) => storage.remove(key).catch(() => undefined)));
    throw error;
  }
  return { ids: input.files.map((f) => f.id), keys: written };
}

export function assignFileIds<T>(files: T[]): Array<T & { id: string }> {
  return files.map((f) => ({ ...f, id: randomUUID() }));
}

/** Removes objects written for a submission whose transaction did not commit. */
export async function removeObjects(keys: string[], storage: StorageAdapter = getStorage()) {
  await Promise.all(keys.map((key) => storage.remove(key).catch(() => undefined)));
}

type ScanJob = { tenantId: string; fileId: string };

/**
 * The `formfile.scan` job (A7, A8). Idempotent by file id: a file that is no longer pending is left
 * alone. On the last try a failure marks the file `scan_failed` and tells the owner, then the error
 * goes on so the failed-job alert is recorded.
 */
export async function scanFormFile(
  data: ScanJob,
  job: { retryCount: number; retryLimit: number },
  opts: { db?: Db; storage?: StorageAdapter; scanner?: ScanAdapter; now?: Date } = {}
): Promise<void> {
  const db = opts.db ?? getWorkerDb();
  const ctx = { tenantId: data.tenantId, role: 'system' } as const;
  const now = () => (opts.now ?? new Date()).toISOString();
  try {
    await withTenant(
      ctx,
      async (tx) => {
        const [row] = await tx
          .select({ key: formFiles.storageKey, status: formFiles.scanStatus })
          .from(formFiles)
          .where(eq(formFiles.id, data.fileId))
          .limit(1);
        if (!row?.key || row.status !== 'pending') return;
        const object = await (opts.storage ?? getStorage()).get(row.key);
        if (!object) throw new Error('form file object missing');
        const { result } = await (opts.scanner ?? getScanner()).scan(object.body);
        await tx
          .update(formFiles)
          .set({ scanStatus: result, scannedAt: now() })
          .where(eq(formFiles.id, data.fileId));
        await emitEvent(tx, {
          name: 'form_file.scanned',
          tenantId: data.tenantId,
          actor: { type: 'system' },
          payload: { fileId: data.fileId, status: result }
        });
        if (result === 'infected') {
          await audit(tx, {
            action: 'form_file.infected',
            entity: 'form_file',
            entityId: data.fileId
          });
          await notify(tx, {
            type: 'action_needed',
            title: 'A file sent through your form was blocked',
            body: 'A visitor attached a file that failed the malware check. It was not opened and cannot be downloaded.',
            link: '/forms/submissions'
          });
        }
      },
      { db }
    );
  } catch (error) {
    if (job.retryCount + 1 >= job.retryLimit) {
      await withTenant(
        ctx,
        async (tx) => {
          const [changed] = await tx
            .update(formFiles)
            .set({ scanStatus: 'scan_failed', scannedAt: now() })
            .where(and(eq(formFiles.id, data.fileId), eq(formFiles.scanStatus, 'pending')))
            .returning({ id: formFiles.id });
          if (!changed) return;
          await emitEvent(tx, {
            name: 'form_file.scanned',
            tenantId: data.tenantId,
            actor: { type: 'system' },
            payload: { fileId: data.fileId, status: 'scan_failed' }
          });
          await notify(tx, {
            type: 'action_needed',
            title: 'A file could not be checked',
            body: 'A file attached to a form could not be checked for malware, so it cannot be opened. Ask Kynetic to run the check again.',
            link: '/forms/submissions'
          });
        },
        { db }
      );
    }
    throw error;
  }
}

/** Opening a file is allowed once it is clean, or `skipped` (no scanner, images and PDFs only). */
const OPENABLE = new Set(['clean', 'skipped']);

/**
 * Runs after the caller's permission check (A7, A10). Another business's file, a purged one or a
 * missing one is NOT_FOUND; a file that is not clean is `FILE_NOT_CLEAN` (a 409). Every link is
 * audited with the actor and the file id; the link itself is never logged.
 */
export async function formFileUrlIn(
  tx: Tx,
  tenantId: string,
  fileId: string,
  storage: StorageAdapter = getStorage()
): Promise<{ url: string; expiresInSeconds: number }> {
  if (!/^[0-9a-f-]{36}$/i.test(fileId)) throw new AppError('NOT_FOUND');
  const [row] = await tx
    .select({ key: formFiles.storageKey, status: formFiles.scanStatus })
    .from(formFiles)
    .where(eq(formFiles.id, fileId))
    .limit(1);
  if (!row?.key || !keyBelongsToTenant(tenantId, row.key)) throw new AppError('NOT_FOUND');
  if (!OPENABLE.has(row.status))
    throw new AppError('CONFLICT', {
      message: 'This file has not passed the safety check, so it cannot be opened.',
      fieldErrors: { file: ['FILE_NOT_CLEAN'] }
    });
  const url = await mintSignedUrl(storage, tenantId, row.key);
  await audit(tx, { action: 'form_file.url', entity: 'form_file', entityId: fileId });
  return { url, expiresInSeconds: SIGNED_URL_TTL_S };
}

/** Portal users: anyone who may read the business's data. */
export async function getFormFileUrl(
  ctx: TenantContextInput,
  actor: Actor,
  fileId: string,
  opts: { db?: Db; storage?: StorageAdapter } = {}
) {
  authorize(actor, 'tenant_data.read', ctx.tenantId);
  return withTenant(ctx, (tx) => formFileUrlIn(tx, ctx.tenantId, fileId, opts.storage), {
    db: opts.db
  });
}

/**
 * A11. Part of the daily retention job, per business. Removes objects past `purge_after`, and files
 * never attached to a submission after an hour, then keeps the row with no name and no key. Removing
 * an object that is already gone counts as done, so a second run is safe.
 */
export async function purgeFormFiles(
  tx: Tx,
  tenantId: string,
  now: Date,
  storage: () => StorageAdapter = getStorage
): Promise<number> {
  const orphanBefore = new Date(now.getTime() - ORPHAN_AFTER_MS).toISOString();
  const due = await tx
    .select({ id: formFiles.id, key: formFiles.storageKey })
    .from(formFiles)
    .where(
      and(
        isNull(formFiles.purgedAt),
        isNotNull(formFiles.storageKey),
        or(
          lt(formFiles.purgeAfter, now.toISOString()),
          and(isNull(formFiles.submissionId), lt(formFiles.createdAt, orphanBefore))
        )
      )
    );
  for (const file of due) {
    if (file.key && keyBelongsToTenant(tenantId, file.key)) await storage().remove(file.key);
    await tx
      .update(formFiles)
      .set({ purgedAt: now.toISOString(), storageKey: null, originalName: null })
      .where(eq(formFiles.id, file.id));
    await emitEvent(tx, {
      name: 'form_file.purged',
      tenantId,
      actor: { type: 'system' },
      payload: { fileId: file.id }
    });
  }
  return due.length;
}

/** A3 and A9: the one place a form file key is built. Exposed for the key tests. */
export function formFileKey(tenantId: string, formId: string, fileId: string, type: FileType) {
  return tenantKey(tenantId, 'forms', formId, `${fileId}.${EXTENSION_FOR[type]}`);
}
