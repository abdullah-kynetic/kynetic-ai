import { authorize, ForbiddenError, type Actor } from '../auth';
import { keyBelongsToTenant, mintSignedUrl, type StorageAdapter } from '../adapters/storage';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import { calls } from '../db/schema';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { eq } from 'drizzle-orm';

/**
 * The only way to reach a call recording (F-27): permission and module checks, a tenant-scoped read
 * (another tenant's call is a 404), then a five-minute signed URL. The object key is never returned.
 */
export async function getCallRecordingUrl(
  actor: Actor,
  ctx: TenantContextInput,
  callId: string,
  storage: StorageAdapter
): Promise<{ url: string }> {
  authorize(actor, 'calls.read', ctx.tenantId);
  return getCallRecordingUrlFor(ctx, callId, storage);
}

/** Runs after the caller's permission check. The service API uses this with its token scope as the check. */
export async function getCallRecordingUrlFor(
  ctx: TenantContextInput,
  callId: string,
  storage: StorageAdapter,
  opts: { tx?: Tx } = {}
): Promise<{ url: string }> {
  await requireModule(ctx, 'alex_core', opts);
  const read = async (tx: Tx) => {
    const [row] = await tx
      .select({ recordingKey: calls.recordingKey })
      .from(calls)
      .where(eq(calls.id, callId))
      .limit(1);
    return row?.recordingKey ?? null;
  };
  const key = opts.tx ? await read(opts.tx) : await withTenant(ctx, read);
  if (!key) throw new AppError('NOT_FOUND');
  return { url: await mintSignedUrl(storage, ctx.tenantId, key) };
}

export type DeleteRecordingResult = { deleted: boolean };

/**
 * SPEC-1-10-A7. Deletes one call's recording on request: removes the stored object, clears the key
 * and the provider link, stamps `recording_deleted_at` and writes an audit row, in one transaction.
 * The client owner (or a Kynetic admin viewing the client) may do it. Another client's call is a 404.
 * The transcript and the call row stay; only the audio goes.
 */
export async function deleteCallRecording(
  ctx: TenantContextInput,
  callId: string,
  storage: StorageAdapter,
  opts: { db?: Db } = {}
): Promise<DeleteRecordingResult> {
  if (ctx.role !== 'owner' && ctx.role !== 'admin') throw new ForbiddenError();
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx
        .select({
          id: calls.id,
          recordingKey: calls.recordingKey,
          recordingProviderUrl: calls.recordingProviderUrl
        })
        .from(calls)
        .where(eq(calls.id, callId))
        .limit(1)
        .for('update');
      if (!row) throw new AppError('NOT_FOUND');
      if (!row.recordingKey && !row.recordingProviderUrl) return { deleted: false };
      if (row.recordingKey && keyBelongsToTenant(ctx.tenantId, row.recordingKey)) {
        await storage.remove(row.recordingKey);
      }
      const now = new Date().toISOString();
      await tx
        .update(calls)
        .set({
          recordingKey: null,
          recordingProviderUrl: null,
          recordingDeletedAt: now,
          updatedAt: now
        })
        .where(eq(calls.id, callId));
      await audit(tx, {
        action: 'calls.recording_deleted',
        entity: 'call',
        entityId: callId,
        before: { hadRecording: true },
        after: { hadRecording: false, reason: 'request' }
      });
      return { deleted: true };
    },
    { db: opts.db }
  );
}
