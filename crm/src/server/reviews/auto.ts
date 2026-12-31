import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import { canContact } from '../consent';
import type { Tx } from '../db/client';
import { contacts, reviewRequests, reviewSettings } from '../db/schema';
import { getWorkerDb } from '../db/client';
import { subscribe, type EventEnvelope } from '../events';
import { withTenant, type TenantContextInput } from '../tenancy';
import { enqueueReviewSend } from './send';
import { reviewAskEligible } from '../automations/message-rules';

// SPEC-2-07. Every customer whose job or appointment is completed is asked for a review.
// There is no star filtering: nothing in this file reads a rating, sentiment or score to decide
// whether a request is created or sent. The only reasons for no request are consent, opt-out, DNC,
// the one-per-window rule, a missing contact and the switches.

export const REVIEW_AUTO_SUBSCRIBER = 'review-auto-request';

export const reviewSettingsSchema = z.strictObject({
  autoRequestEnabled: z.boolean(),
  delayMinutes: z.number().int().min(0).max(20160),
  windowDays: z.number().int().min(7).max(730),
  channelPreference: z.enum(['sms_then_email', 'email_then_sms', 'sms', 'email']),
  messageTemplate: z.string().max(400).nullable()
});
export type ReviewSettingsInput = z.infer<typeof reviewSettingsSchema>;

export const REVIEW_SETTING_DEFAULTS: ReviewSettingsInput = {
  autoRequestEnabled: false,
  delayMinutes: 1440,
  windowDays: 90,
  channelPreference: 'sms_then_email',
  messageTemplate: null
};

export type AutoRequestSource = 'appointment' | 'job' | 'api';
export type AutoRequestResult =
  | { status: 'queued'; id: string }
  | {
      status: 'skipped';
      reason: 'disabled' | 'duplicate' | 'window' | 'no_contact' | 'no_consent';
    };

export const hashLinkToken = (token: string) => createHash('sha256').update(token).digest('hex');
export const newLinkToken = () => randomBytes(16).toString('hex');

export async function getReviewSettings(tx: Tx): Promise<ReviewSettingsInput> {
  const [row] = await tx.select().from(reviewSettings).limit(1);
  if (!row) return { ...REVIEW_SETTING_DEFAULTS };
  return {
    autoRequestEnabled: row.autoRequestEnabled,
    delayMinutes: row.delayMinutes,
    windowDays: row.windowDays,
    channelPreference: row.channelPreference as ReviewSettingsInput['channelPreference'],
    messageTemplate: row.messageTemplate
  };
}

export async function saveReviewSettings(
  tx: Tx,
  input: ReviewSettingsInput
): Promise<ReviewSettingsInput> {
  const v = reviewSettingsSchema.parse(input);
  await tx
    .insert(reviewSettings)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      ...v,
      updatedAt: new Date().toISOString()
    })
    .onConflictDoUpdate({
      target: reviewSettings.tenantId,
      set: { ...v, updatedAt: new Date().toISOString() }
    });
  await audit(tx, {
    action: 'review.settings',
    entity: 'review_settings',
    entityId: 'settings',
    after: v
  });
  return v;
}

function channelOrder(pref: ReviewSettingsInput['channelPreference']): ('sms' | 'email')[] {
  if (pref === 'sms' || pref === 'email') return [pref];
  return pref === 'sms_then_email' ? ['sms', 'email'] : ['email', 'sms'];
}

/**
 * Queues one request for a completion, inside the caller's transaction. Safe to call twice for the
 * same (source, sourceRef): the unique index makes the second call a no-op.
 */
export async function autoRequestReview(
  ctx: TenantContextInput,
  tx: Tx,
  input: { contactId: string; source: AutoRequestSource; sourceRef: string },
  now: Date = new Date()
): Promise<AutoRequestResult> {
  const settings = await getReviewSettings(tx);
  if (!settings.autoRequestEnabled) return { status: 'skipped', reason: 'disabled' };

  const [dup] = await tx
    .select({ id: reviewRequests.id })
    .from(reviewRequests)
    .where(
      and(eq(reviewRequests.source, input.source), eq(reviewRequests.sourceRef, input.sourceRef))
    )
    .limit(1);
  if (dup) return { status: 'skipped', reason: 'duplicate' };

  const [contact] = await tx
    .select({
      id: contacts.id,
      deletedAt: contacts.deletedAt,
      mergedIntoId: contacts.mergedIntoId
    })
    .from(contacts)
    .where(eq(contacts.id, input.contactId))
    .limit(1);
  if (!contact || contact.deletedAt || contact.mergedIntoId)
    return { status: 'skipped', reason: 'no_contact' };

  // One request per contact per window. Serialised per contact so two completions cannot both pass.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${input.contactId}, 0))`);
  const since = new Date(now.getTime() - settings.windowDays * 86_400_000).toISOString();
  const [recent] = await tx
    .select({ id: reviewRequests.id })
    .from(reviewRequests)
    .where(
      and(
        eq(reviewRequests.contactId, input.contactId),
        gte(reviewRequests.requestedAt, since),
        inArray(reviewRequests.status, ['queued', 'sent', 'completed'])
      )
    )
    .limit(1);
  if (recent) return { status: 'skipped', reason: 'window' };

  // First allowed channel in the preference order. Consent is the gate's job again at send time.
  let channel: 'sms' | 'email' | null = null;
  for (const c of channelOrder(settings.channelPreference)) {
    if ((await canContact(ctx, input.contactId, c, now, { tx })).allowed) {
      channel = c;
      break;
    }
  }
  if (!channel) return { status: 'skipped', reason: 'no_consent' };

  const token = newLinkToken();
  const sendAfter = new Date(now.getTime() + settings.delayMinutes * 60_000);
  const [row] = await tx
    .insert(reviewRequests)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      contactId: input.contactId,
      channel,
      status: 'queued',
      requestedAt: now.toISOString(),
      source: input.source,
      sourceRef: input.sourceRef,
      sendAfter: sendAfter.toISOString(),
      linkTokenHash: hashLinkToken(token)
    })
    .onConflictDoNothing()
    .returning({ id: reviewRequests.id });
  if (!row) return { status: 'skipped', reason: 'duplicate' };
  await audit(tx, {
    action: 'review.request',
    entity: 'review_request',
    entityId: row.id,
    after: { source: input.source, channel, status: 'queued' }
  });
  await enqueueReviewSend(tx, { tenantId: ctx.tenantId, requestId: row.id }, sendAfter);
  return { status: 'queued', id: row.id };
}

/** Appointment completion triggers a request. `job.completed` joins once the jobs module exists (OQ-14). */
export function registerReviewAutoSubscriber(): void {
  const handle = async (env: EventEnvelope) => {
    const id = env.payload.appointmentId;
    if (typeof id !== 'string') return;
    // Only completed jobs are asked; the duplicate check in autoRequestReview covers "not asked yet".
    if (
      env.name === 'appointment.updated' &&
      !reviewAskEligible({ status: String(env.payload.status ?? ''), alreadyAsked: false })
    )
      return;
    const ctx: TenantContextInput = { tenantId: env.tenantId, role: 'system' };
    await withTenant(
      ctx,
      async (tx) => {
        const rows = await tx.execute<{ contact_id: string | null }>(
          sql`select contact_id from appointments where id = ${id} limit 1`
        );
        const contactId = Array.from(rows)[0]?.contact_id;
        if (!contactId) return;
        await autoRequestReview(ctx, tx, {
          contactId,
          source: 'appointment',
          sourceRef: id
        });
      },
      { db: getWorkerDb() }
    );
  };
  for (const name of ['appointment.updated', 'appointment.completed']) {
    subscribe(name, REVIEW_AUTO_SUBSCRIBER, handle, { module: 'opm' });
  }
}
