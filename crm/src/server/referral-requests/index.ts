import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { recordActivity } from '../activity';
import { audit } from '../audit';
import { canContact, type ConsentChannel } from '../consent';
import type { Db, Tx } from '../db/client';
import {
  appointments,
  clientReferrals,
  consents,
  contacts,
  dealContacts,
  deals,
  referralAudience,
  referralRequests,
  referralRequestSettings
} from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';
import { enqueueReferralSend } from './send';
import { TEMPLATE_MAX } from './message';

export { DEFAULT_TEMPLATE, referralMessage, TEMPLATE_MAX } from './message';

/**
 * SPEC-RR-01. A client asks a few chosen happy past customers whether they know someone who needs
 * help. A person picks the audience (nothing here reads a rating, sentiment or score), consent must be
 * documented, and every send goes through the outbound gate. The send flag ships off.
 */

export const REFERRAL_BATCH_MAX = 25;
export const NOTE_MAX = 200;

export const referralSettingsSchema = z.strictObject({
  minDaysSinceJob: z.number().int().min(0).max(365),
  windowDays: z.number().int().min(30).max(730),
  channelPreference: z.enum(['sms_then_email', 'email_then_sms', 'sms', 'email']),
  messageTemplate: z.string().max(TEMPLATE_MAX).nullable()
});
export type { ReferralSettings } from './types';
import type { ReferralSettings } from './types';
import { REFERRAL_TIMING } from '../automations/message-rules';

export const REFERRAL_SETTING_DEFAULTS: ReferralSettings = {
  // Ask before the job ends or right at completion (message-rules.ts REFERRAL_TIMING).
  minDaysSinceJob: REFERRAL_TIMING.minDaysSinceJob,
  windowDays: 180,
  channelPreference: 'sms_then_email',
  messageTemplate: null
};

export type RefusalReason =
  | 'not_in_audience'
  | 'not_past_client'
  | 'no_documented_consent'
  | 'opted_out'
  | 'consent_revoked'
  | 'internal_dnc'
  | 'window'
  | 'no_contact';

export type QueueOutcome =
  | { contactId: string; status: 'queued'; id: string; channel: 'sms' | 'email' }
  | { contactId: string; status: 'refused'; reason: RefusalReason };

export type RefOpts = { db?: Db; tx?: Tx; now?: Date };

function run<T>(ctx: TenantContextInput, opts: RefOpts, fn: (tx: Tx) => Promise<T>) {
  return opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });
}

const gate = async (ctx: TenantContextInput, tx: Tx, write: boolean) => {
  if (write && ctx.readOnly) throw new AppError('FORBIDDEN');
  await requireModule(ctx, 'referral_requests', { tx });
};

const DAY = 86_400_000;

export async function getReferralSettings(tx: Tx): Promise<ReferralSettings> {
  const [row] = await tx.select().from(referralRequestSettings).limit(1);
  if (!row) return { ...REFERRAL_SETTING_DEFAULTS };
  return {
    minDaysSinceJob: row.minDaysSinceJob,
    windowDays: row.windowDays,
    channelPreference: row.channelPreference as ReferralSettings['channelPreference'],
    messageTemplate: row.messageTemplate
  };
}

export async function saveReferralSettings(
  ctx: TenantContextInput,
  input: ReferralSettings,
  opts: RefOpts = {}
): Promise<ReferralSettings> {
  const v = parseInput(referralSettingsSchema, input);
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, true);
    const at = (opts.now ?? new Date()).toISOString();
    await tx
      .insert(referralRequestSettings)
      .values({ tenantId: sql`app_tenant_id()` as unknown as string, ...v, updatedAt: at })
      .onConflictDoUpdate({
        target: referralRequestSettings.tenantId,
        set: { ...v, updatedAt: at }
      });
    await audit(tx, {
      action: 'referral_request.settings',
      entity: 'referral_request_settings',
      entityId: 'settings',
      after: v
    });
    return v;
  });
}

export async function readReferralSettings(ctx: TenantContextInput, opts: RefOpts = {}) {
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, false);
    return getReferralSettings(tx);
  });
}

/** Marks a contact as a happy past client. A person's call: the portal never infers it. */
export async function markHappyClient(
  ctx: TenantContextInput,
  input: { contactId: string; note?: string },
  opts: RefOpts = {}
): Promise<{ id: string }> {
  const value = parseInput(
    z.strictObject({ contactId: uuidSchema, note: z.string().trim().max(NOTE_MAX).default('') }),
    input
  );
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, true);
    const [contact] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(
        and(
          eq(contacts.id, value.contactId),
          isNull(contacts.deletedAt),
          isNull(contacts.mergedIntoId)
        )
      )
      .limit(1);
    if (!contact) throw new AppError('NOT_FOUND');
    const [live] = await tx
      .select({ id: referralAudience.id })
      .from(referralAudience)
      .where(
        and(eq(referralAudience.contactId, value.contactId), isNull(referralAudience.removedAt))
      )
      .limit(1);
    if (live) {
      await tx
        .update(referralAudience)
        .set({ note: value.note })
        .where(eq(referralAudience.id, live.id));
      return { id: live.id };
    }
    const [row] = await tx
      .insert(referralAudience)
      .values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        contactId: value.contactId,
        markedBy: ctx.userId ?? null,
        note: value.note,
        markedAt: (opts.now ?? new Date()).toISOString()
      })
      .returning({ id: referralAudience.id });
    await audit(tx, {
      action: 'referral_audience.mark',
      entity: 'referral_audience',
      entityId: row.id,
      after: { contactId: value.contactId }
    });
    return { id: row.id };
  });
}

/** Removes the mark and cancels the contact's queued requests (SPEC-RR-01 rule 1). */
export async function unmarkHappyClient(
  ctx: TenantContextInput,
  input: { contactId: string },
  opts: RefOpts = {}
): Promise<{ cancelled: number }> {
  const { contactId } = parseInput(z.strictObject({ contactId: uuidSchema }), input);
  const now = opts.now ?? new Date();
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, true);
    await tx
      .update(referralAudience)
      .set({ removedAt: now.toISOString() })
      .where(and(eq(referralAudience.contactId, contactId), isNull(referralAudience.removedAt)));
    const cancelled = await tx
      .update(referralRequests)
      .set({ status: 'cancelled', cancelReason: 'removed_from_audience' })
      .where(and(eq(referralRequests.contactId, contactId), eq(referralRequests.status, 'queued')))
      .returning({ id: referralRequests.id });
    await audit(tx, {
      action: 'referral_audience.unmark',
      entity: 'referral_audience',
      entityId: contactId,
      after: { cancelled: cancelled.length }
    });
    return { cancelled: cancelled.length };
  });
}

/** SPEC-RR-01 rule 2: a won deal or a completed appointment at least `minDays` old. */
async function isPastClient(
  tx: Tx,
  contactId: string,
  minDays: number,
  now: Date
): Promise<boolean> {
  const cutoff = new Date(now.getTime() - minDays * DAY).toISOString();
  const [won] = await tx
    .select({ id: deals.id })
    .from(dealContacts)
    .innerJoin(deals, eq(deals.id, dealContacts.dealId))
    .where(
      and(eq(dealContacts.contactId, contactId), isNull(deals.deletedAt), lte(deals.wonAt, cutoff))
    )
    .limit(1);
  if (won) return true;
  const [done] = await tx
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(
        eq(appointments.contactId, contactId),
        eq(appointments.status, 'completed'),
        lte(appointments.endsAt, cutoff)
      )
    )
    .limit(1);
  return !!done;
}

/** SPEC-RR-01 rule 3: the newest consent for the channel is a grant with stored wording, not revoked. */
async function documentedConsent(
  tx: Tx,
  contactId: string,
  channel: ConsentChannel
): Promise<string | null> {
  const [row] = await tx
    .select()
    .from(consents)
    .where(and(eq(consents.contactId, contactId), eq(consents.channel, channel)))
    .orderBy(desc(consents.capturedAt))
    .limit(1);
  if (!row || row.kind === 'opt_out' || row.kind === 'dnc' || row.revokedAt) return null;
  return row.capturedText && row.capturedText.trim() ? row.id : null;
}

function channelOrder(pref: ReferralSettings['channelPreference']): ('sms' | 'email')[] {
  if (pref === 'sms' || pref === 'email') return [pref];
  return pref === 'sms_then_email' ? ['sms', 'email'] : ['email', 'sms'];
}

const CONSENT_REASONS: RefusalReason[] = ['opted_out', 'consent_revoked', 'internal_dnc'];

/** Decides one contact without writing anything. Used by queueing and by the audience preview. */
export async function checkEligibility(
  ctx: TenantContextInput,
  tx: Tx,
  contactId: string,
  settings: ReferralSettings,
  now: Date
): Promise<
  { ok: true; channel: 'sms' | 'email'; consentId: string } | { ok: false; reason: RefusalReason }
> {
  const [contact] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(eq(contacts.id, contactId), isNull(contacts.deletedAt), isNull(contacts.mergedIntoId))
    )
    .limit(1);
  if (!contact) return { ok: false, reason: 'no_contact' };
  const [marked] = await tx
    .select({ id: referralAudience.id })
    .from(referralAudience)
    .where(and(eq(referralAudience.contactId, contactId), isNull(referralAudience.removedAt)))
    .limit(1);
  if (!marked) return { ok: false, reason: 'not_in_audience' };
  if (!(await isPastClient(tx, contactId, settings.minDaysSinceJob, now)))
    return { ok: false, reason: 'not_past_client' };

  // One ask per window. Serialised per contact so two batches cannot both pass.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${contactId}, 1))`);
  const since = new Date(now.getTime() - settings.windowDays * DAY).toISOString();
  const [recent] = await tx
    .select({ id: referralRequests.id })
    .from(referralRequests)
    .where(
      and(
        eq(referralRequests.contactId, contactId),
        sql`${referralRequests.requestedAt} >= ${since}`,
        inArray(referralRequests.status, ['queued', 'sent', 'completed'])
      )
    )
    .limit(1);
  if (recent) return { ok: false, reason: 'window' };

  let last: RefusalReason = 'no_documented_consent';
  for (const channel of channelOrder(settings.channelPreference)) {
    const decision = await canContact(ctx, contactId, channel, now, { tx, audit: false });
    // Quiet hours only defer a send; they never stop a request from being queued.
    if (!decision.allowed && decision.reason !== 'quiet_hours') {
      const r = decision.reason as RefusalReason;
      if (CONSENT_REASONS.includes(r)) last = r;
      continue;
    }
    const consentId = await documentedConsent(tx, contactId, channel);
    if (consentId) return { ok: true, channel, consentId };
  }
  return { ok: false, reason: last };
}

export const queueSchema = z.strictObject({
  contactIds: z.array(uuidSchema).min(1).max(REFERRAL_BATCH_MAX),
  source: z.enum(['manual', 'api']).default('manual')
});
export type QueueInput = z.input<typeof queueSchema>;

/**
 * Queues one request per named contact (SPEC-RR-01 rule 6: explicit, at most 25, no automatic path).
 * Each contact gets its own outcome; a refusal never stops the rest.
 */
export async function queueReferralRequests(
  ctx: TenantContextInput,
  input: QueueInput,
  opts: RefOpts = {}
): Promise<QueueOutcome[]> {
  const value = parseInput(queueSchema, input);
  const now = opts.now ?? new Date();
  const ids = [...new Set(value.contactIds)];
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, true);
    const settings = await getReferralSettings(tx);
    const out: QueueOutcome[] = [];
    for (const contactId of ids) {
      const r = await checkEligibility(ctx, tx, contactId, settings, now);
      if (!r.ok) {
        out.push({ contactId, status: 'refused', reason: r.reason });
        continue;
      }
      const [row] = await tx
        .insert(referralRequests)
        .values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          contactId,
          channel: r.channel,
          status: 'queued',
          source: value.source,
          requestedAt: now.toISOString(),
          sendAfter: now.toISOString(),
          consentId: r.consentId,
          createdBy: ctx.userId ?? null
        })
        .returning({ id: referralRequests.id });
      await audit(tx, {
        action: 'referral_request.queue',
        entity: 'referral_request',
        entityId: row.id,
        after: { channel: r.channel, source: value.source }
      });
      await recordActivity(tx, {
        contactId,
        type: 'system',
        refTable: 'referral_request',
        refId: row.id,
        summary: `Referral request queued (${r.channel})`,
        actor: ctx.userId ? { type: 'user', id: ctx.userId } : { type: 'system' },
        occurredAt: now
      });
      await enqueueReferralSend(tx, { tenantId: ctx.tenantId, requestId: row.id }, now);
      out.push({ contactId, status: 'queued', id: row.id, channel: r.channel });
    }
    return out;
  });
}

export type ReferralRequestRow = {
  id: string;
  contactId: string;
  contactName: string;
  channel: string;
  status: string;
  cancelReason: string | null;
  requestedAt: string;
  sentAt: string | null;
};

export async function listReferralRequests(
  ctx: TenantContextInput,
  filter: { status?: string } = {},
  opts: RefOpts = {}
): Promise<{ rows: ReferralRequestRow[]; flagOn: boolean }> {
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, false);
    const rows = await tx
      .select({
        id: referralRequests.id,
        contactId: referralRequests.contactId,
        contactName: sql<string>`coalesce(nullif(trim(${contacts.firstName} || ' ' || coalesce(${contacts.lastName}, '')), ''), 'Unnamed contact')`,
        channel: referralRequests.channel,
        status: referralRequests.status,
        cancelReason: referralRequests.cancelReason,
        requestedAt: referralRequests.requestedAt,
        sentAt: referralRequests.sentAt
      })
      .from(referralRequests)
      .innerJoin(contacts, eq(contacts.id, referralRequests.contactId))
      .where(filter.status ? eq(referralRequests.status, filter.status) : undefined)
      .orderBy(desc(referralRequests.requestedAt))
      .limit(100);
    return { rows, flagOn: getEnv().REFERRAL_REQUESTS_ENABLED };
  });
}

export async function listAudience(ctx: TenantContextInput, opts: RefOpts = {}) {
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, false);
    return tx
      .select({
        contactId: referralAudience.contactId,
        contactName: sql<string>`coalesce(nullif(trim(${contacts.firstName} || ' ' || coalesce(${contacts.lastName}, '')), ''), 'Unnamed contact')`,
        markedAt: referralAudience.markedAt,
        note: referralAudience.note
      })
      .from(referralAudience)
      .innerJoin(contacts, eq(contacts.id, referralAudience.contactId))
      .where(isNull(referralAudience.removedAt))
      .orderBy(desc(referralAudience.markedAt))
      .limit(200);
  });
}

/** Contacts a person can mark: live contacts not already in the audience. Newest first, 100 at most. */
export async function markableContacts(ctx: TenantContextInput, opts: RefOpts = {}) {
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, false);
    const rows = await tx
      .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName })
      .from(contacts)
      .where(
        and(
          isNull(contacts.deletedAt),
          isNull(contacts.mergedIntoId),
          sql`not exists (select 1 from referral_audience a where a.contact_id = ${contacts.id} and a.removed_at is null)`
        )
      )
      .orderBy(desc(contacts.createdAt))
      .limit(100);
    return rows.map((r) => ({
      id: r.id,
      name: [r.firstName, r.lastName].filter(Boolean).join(' ') || 'Unnamed contact'
    }));
  });
}

/** SPEC-RR-01 rule 8: a referral that came from a request completes that request, once. */
export async function linkReferralToRequest(
  ctx: TenantContextInput,
  input: { referralId: string; requestId: string },
  opts: RefOpts = {}
): Promise<{ linked: true }> {
  const value = parseInput(
    z.strictObject({ referralId: uuidSchema, requestId: uuidSchema }),
    input
  );
  const now = opts.now ?? new Date();
  return run(ctx, opts, async (tx) => {
    await gate(ctx, tx, true);
    const [req] = await tx
      .select({ id: referralRequests.id, status: referralRequests.status })
      .from(referralRequests)
      .where(eq(referralRequests.id, value.requestId))
      .limit(1);
    const [ref] = await tx
      .select({ id: clientReferrals.id })
      .from(clientReferrals)
      .where(eq(clientReferrals.id, value.referralId))
      .limit(1);
    if (!req || !ref) throw new AppError('NOT_FOUND');
    await tx
      .update(clientReferrals)
      .set({ requestId: req.id })
      .where(eq(clientReferrals.id, ref.id));
    await tx
      .update(referralRequests)
      .set({ status: 'completed', completedAt: now.toISOString() })
      .where(and(eq(referralRequests.id, req.id), eq(referralRequests.status, 'sent')));
    await audit(tx, {
      action: 'referral_request.link',
      entity: 'referral_request',
      entityId: req.id,
      after: { referralId: ref.id }
    });
    return { linked: true as const };
  });
}

export {
  enqueueReferralSend,
  registerReferralSendWorker,
  sendReferralRequest,
  sweepQueuedReferralRequests,
  type ReferralSendJob,
  type ReferralSendOutcome
} from './send';
