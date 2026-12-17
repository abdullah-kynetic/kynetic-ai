import { and, desc, eq, gte, lt } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Tx } from '../db/client';
import { formSubmissions } from '../db/schema';
import { AppError } from '../errors';
import { enqueue } from '../jobs';

// SPEC-5-03 sections 5 and 10: list submissions and replay a failed one. Both run inside the caller's
// tenant transaction (portal session or service token), so RLS decides which rows exist.

export const SUBMISSION_STATUSES = [
  'received',
  'processed',
  'failed',
  'spam_dropped',
  'consent_error'
] as const;

export const listSubmissionsSchema = z.strictObject({
  formId: z.uuid().optional(),
  status: z.enum(SUBMISSION_STATUSES).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50)
});
export type ListSubmissionsInput = z.input<typeof listSubmissionsSchema>;

/** Newest first. Pass the last row's `createdAt` as `before` for the next page. */
export async function listFormSubmissions(tx: Tx, raw: ListSubmissionsInput = {}) {
  const f = listSubmissionsSchema.parse(raw);
  const rows = await tx
    .select({
      id: formSubmissions.id,
      formId: formSubmissions.formId,
      formVersionId: formSubmissions.formVersionId,
      status: formSubmissions.status,
      values: formSubmissions.values,
      consentSnapshot: formSubmissions.consentSnapshot,
      attribution: formSubmissions.attribution,
      fileIds: formSubmissions.fileIds,
      contactId: formSubmissions.contactId,
      dealId: formSubmissions.dealId,
      errorCode: formSubmissions.errorCode,
      createdAt: formSubmissions.createdAt,
      processedAt: formSubmissions.processedAt
    })
    .from(formSubmissions)
    .where(
      and(
        f.formId ? eq(formSubmissions.formId, f.formId) : undefined,
        f.status ? eq(formSubmissions.status, f.status) : undefined,
        f.from ? gte(formSubmissions.createdAt, f.from) : undefined,
        f.to ? lt(formSubmissions.createdAt, f.to) : undefined,
        f.before ? lt(formSubmissions.createdAt, f.before) : undefined
      )
    )
    .orderBy(desc(formSubmissions.createdAt), desc(formSubmissions.id))
    .limit(f.limit);
  return rows;
}

/**
 * Puts a failed submission back to `received` and queues its stored lead event again. The lead is made
 * once: processing updates the submission only from `received` or `failed`, inside the lead's own
 * transaction. A processed submission answers CONFLICT; an unknown or other-business id NOT_FOUND.
 */
export async function replayFormSubmission(
  tx: Tx,
  submissionId: string
): Promise<{ replayed: true }> {
  const id = z.uuid().safeParse(submissionId);
  if (!id.success) throw new AppError('NOT_FOUND');
  const [row] = await tx
    .update(formSubmissions)
    .set({ status: 'received', errorCode: null })
    .where(and(eq(formSubmissions.id, id.data), eq(formSubmissions.status, 'failed')))
    .returning({ webhookEventId: formSubmissions.webhookEventId });
  if (!row) {
    const [current] = await tx
      .select({ status: formSubmissions.status })
      .from(formSubmissions)
      .where(eq(formSubmissions.id, id.data))
      .limit(1);
    if (!current) throw new AppError('NOT_FOUND');
    throw new AppError('CONFLICT', {
      message: `This submission is ${current.status}, so there is nothing to replay.`
    });
  }
  if (!row.webhookEventId) throw new AppError('CONFLICT');
  await enqueue('webhook.process', { webhookEventId: row.webhookEventId }, { tx });
  await audit(tx, {
    action: 'form_submission.replay',
    entity: 'form_submission',
    entityId: id.data
  });
  return { replayed: true };
}
