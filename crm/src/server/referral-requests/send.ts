import { eq } from 'drizzle-orm';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import { recordActivity } from '../activity';
import { audit } from '../audit';
import type { Tx } from '../db/client';
import { contacts, referralRequestSettings, referralRequests, tenants } from '../db/schema';
import { getEnv } from '../env';
import { enqueue, registerWorker } from '../jobs';
import { getSmsProvider, sendEmailToContact, sendSms } from '../messaging';
import type { OutboundGateOpts } from '../outbound';
import { withTenant, type TenantContextInput } from '../tenancy';
import { referralMessage } from './message';
import { referralCodeFor } from '../automations/message-rules';

// SPEC-RR-01. A queued referral request is sent only when REFERRAL_REQUESTS_ENABLED is on, and then
// through the same outbound gate as every other message (consent, DNC, quiet hours, kill switches).
// This file reaches a customer only through sendSms and sendEmailToContact (SPEC-RR-01-A15).

export type ReferralSendJob = { tenantId: string; requestId: string };

export type ReferralSendOutcome =
  | 'flag_off'
  | 'not_queued'
  | 'sent'
  | 'held'
  | 'cancelled'
  | 'failed';

/** Reasons that will not fix themselves, so the request is cancelled and the reason logged. */
const PERMANENT = new Set([
  'no_consent',
  'consent_revoked',
  'opted_out',
  'internal_dnc',
  'no_address',
  'email_suppressed'
]);

export type ReferralSendDeps = {
  envEnabled?: boolean;
  now?: Date;
  gate?: OutboundGateOpts;
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider;
  /** Schedules the next try of a held request. Defaults to a delayed `referral.send` job. */
  requeue?: (job: ReferralSendJob, at: Date) => Promise<void>;
};

const defaultRequeue = async (job: ReferralSendJob, at: Date) => {
  await enqueue('referral.send', job, {
    singletonKey: `${job.requestId}:${at.toISOString()}`,
    startAfter: at
  });
};

export async function sendReferralRequest(
  job: ReferralSendJob,
  deps: ReferralSendDeps = {}
): Promise<ReferralSendOutcome> {
  if (!(deps.envEnabled ?? getEnv().REFERRAL_REQUESTS_ENABLED)) return 'flag_off';
  const now = deps.now ?? new Date();
  const ctx: TenantContextInput = { tenantId: job.tenantId, role: 'system' };

  const found = await withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: referralRequests.id,
        status: referralRequests.status,
        channel: referralRequests.channel,
        contactId: referralRequests.contactId,
        firstName: contacts.firstName
      })
      .from(referralRequests)
      .innerJoin(contacts, eq(contacts.id, referralRequests.contactId))
      .where(eq(referralRequests.id, job.requestId))
      .limit(1);
    if (!row) return null;
    const [tenant] = await tx
      .select({ name: tenants.name })
      .from(tenants)
      .where(eq(tenants.id, job.tenantId))
      .limit(1);
    const [settings] = await tx.select().from(referralRequestSettings).limit(1);
    return { row, business: tenant?.name ?? 'us', template: settings?.messageTemplate ?? null };
  });
  if (!found || found.row.status !== 'queued') return 'not_queued';

  const text = referralMessage(
    found.row.firstName,
    found.business,
    found.template,
    referralCodeFor(job.tenantId, found.row.contactId)
  );
  const base = {
    contactId: found.row.contactId,
    module: 'referral_requests' as const,
    purpose: 'referral_request',
    idempotencyKey: `referral:${found.row.id}`,
    actor: { type: 'system' as const }
  };
  const result =
    found.row.channel === 'sms'
      ? await sendSms(
          ctx,
          { ...base, body: text },
          { provider: deps.smsProvider ?? getSmsProvider(), now, gate: deps.gate }
        )
      : await sendEmailToContact(
          ctx,
          { ...base, subject: `A quick note from ${found.business}`, body: text },
          { provider: deps.emailProvider, now, gate: deps.gate }
        );

  const finish = async (status: 'sent' | 'cancelled', summary: string, reason?: string) =>
    withTenant(ctx, async (tx) => {
      await tx
        .update(referralRequests)
        .set({
          status,
          cancelReason: status === 'cancelled' ? (reason ?? 'cancelled').slice(0, 120) : null,
          sentAt: status === 'sent' ? now.toISOString() : null
        })
        .where(eq(referralRequests.id, found.row.id));
      await audit(tx, {
        action: `referral_request.${status}`,
        entity: 'referral_request',
        entityId: found.row.id,
        after: { status, reason: reason ?? null }
      });
      await recordActivity(tx, {
        contactId: found.row.contactId,
        type: 'system',
        refTable: 'referral_request',
        refId: found.row.id,
        summary,
        actor: { type: 'system' },
        occurredAt: now
      });
    });

  if (result.status === 'sent') {
    await finish('sent', `Referral request sent (${found.row.channel})`);
    return 'sent';
  }
  if (result.status === 'blocked') {
    if (PERMANENT.has(result.reason)) {
      await finish('cancelled', `Referral request cancelled: ${result.reason}`, result.reason);
      return 'cancelled';
    }
    // Quiet hours, a switch that is off, a pause: it stays queued and can be tried again.
    if (result.retryAt && result.retryAt > now)
      await (deps.requeue ?? defaultRequeue)(job, result.retryAt);
    return 'held';
  }
  await finish('cancelled', `Referral request cancelled: ${result.errorCode}`, result.errorCode);
  return 'failed';
}

/** Queues the send for one request, only while the flag is on. Joins the caller's transaction. */
export async function enqueueReferralSend(
  tx: Tx,
  job: ReferralSendJob,
  startAfter?: Date
): Promise<void> {
  if (!getEnv().REFERRAL_REQUESTS_ENABLED) return;
  await enqueue('referral.send', job, {
    tx,
    singletonKey: job.requestId,
    ...(startAfter ? { startAfter } : {})
  });
}

/** For after the flag is turned on: queue every request that is still waiting. */
export async function sweepQueuedReferralRequests(tenantId: string): Promise<number> {
  if (!getEnv().REFERRAL_REQUESTS_ENABLED) return 0;
  const ids = await withTenant({ tenantId, role: 'system' }, (tx) =>
    tx
      .select({ id: referralRequests.id })
      .from(referralRequests)
      .where(eq(referralRequests.status, 'queued'))
  );
  for (const { id } of ids) {
    await enqueue('referral.send', { tenantId, requestId: id }, { singletonKey: id });
  }
  return ids.length;
}

export async function registerReferralSendWorker(): Promise<void> {
  await registerWorker<ReferralSendJob>('referral.send', async (job) => {
    await sendReferralRequest(job);
  });
}
