import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { messages } from '../db/schema';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { describeBlock, getSmsProvider, sendEmailToContact, sendSms } from '../messaging';
import type { ComposeBlockReason } from '../messaging';
import { checkOutbound } from '../outbound';
import { GATE_RULES_VERSION, type OutboundModule } from '../outbound/types';
import type { ServiceContext } from '../service-auth/authenticate';
import { contactExists } from './reads';

// POST /api/service/messages/send (SPEC-4-S1-01). The one door n8n and agents use to send a text or an
// email. It goes through sendSms / sendEmailToContact, which call checkOutbound first, so a deny means
// no provider call. There is no bypass flag and no reply-to-inbound shortcut.

/** Modules an automated send may belong to. Never `crm` or `alex_core`. */
export const SEND_MODULES = [
  'quote_followup',
  'after_hours',
  'missed_call_textback',
  'reactivation',
  'followup_bundle'
] as const;

const base = {
  contactId: z.uuid(),
  module: z.enum(SEND_MODULES),
  purpose: z.string().min(1).max(64),
  recipe: z.string().min(1).max(64),
  runId: z.uuid().optional(),
  correlationId: z.uuid().optional(),
  dryRun: z.boolean().default(false)
};

export const serviceSendSchema = z.discriminatedUnion('channel', [
  z.strictObject({ ...base, channel: z.literal('sms'), body: z.string().min(1).max(1000) }),
  z.strictObject({
    ...base,
    channel: z.literal('email'),
    body: z.string().min(1).max(5000),
    subject: z.string().min(1).max(200)
  })
]);
export type ServiceSendInput = z.output<typeof serviceSendSchema>;

export type ServiceSendResult = {
  decision: 'allowed' | 'denied';
  reason: string | null;
  reasonText: string | null;
  retryAt: string | null;
  ruleVersion: string;
  status: 'sent' | 'blocked' | 'failed' | 'dry_run';
  messageId: string | null;
  errorCode?: string;
};

const denied = (
  reason: string,
  channel: 'sms' | 'email',
  retryAt: Date | undefined,
  status: 'blocked' | 'dry_run'
): ServiceSendResult => ({
  decision: 'denied',
  reason,
  reasonText: describeBlock(reason as ComposeBlockReason, channel, retryAt),
  retryAt: retryAt ? retryAt.toISOString() : null,
  ruleVersion: GATE_RULES_VERSION,
  status,
  messageId: null
});

/**
 * Runs inside withServiceTenant. Client tokens only: the owner admin key may not send (Q2, A10).
 * The send itself opens its own tenant transactions, exactly like every other send path.
 */
export async function sendServiceMessage(
  tx: Tx,
  svc: ServiceContext,
  input: ServiceSendInput
): Promise<ServiceSendResult> {
  if (!svc.tokenId || svc.adminKeyId) {
    throw new AppError('FORBIDDEN', { message: 'The admin key cannot send messages.' });
  }
  await contactExists(tx, input.contactId);
  const ctx = { tenantId: svc.tenantId, role: 'system' as const };
  const gateModule = input.module as OutboundModule;
  const now = new Date();

  if (input.dryRun) {
    // Same decision, no send and no blocked-activity row.
    const d = await checkOutbound(
      ctx,
      {
        contactId: input.contactId,
        channel: input.channel,
        module: gateModule,
        purpose: input.purpose,
        initiator: 'ai'
      },
      now,
      { tx, audit: false }
    );
    if (!d.allowed) return denied(d.reason, input.channel, d.retryAt, 'dry_run');
    return {
      decision: 'allowed',
      reason: null,
      reasonText: null,
      retryAt: null,
      ruleVersion: GATE_RULES_VERSION,
      status: 'dry_run',
      messageId: null
    };
  }

  const idempotencyKey = `svc-${input.runId ?? 'norun'}-${input.contactId}-${now.getTime()}`;
  const actor = { type: 'automation' as const };
  let result: ServiceSendResult;
  if (input.channel === 'sms') {
    const r = await sendSms(
      ctx,
      {
        contactId: input.contactId,
        module: gateModule,
        body: input.body,
        idempotencyKey,
        purpose: input.purpose,
        actor
      },
      { provider: getSmsProvider(), now, gate: { initiator: 'ai' } }
    );
    result = fromSend(r, input.channel);
  } else {
    const r = await sendEmailToContact(
      ctx,
      {
        contactId: input.contactId,
        module: gateModule,
        subject: input.subject,
        body: input.body,
        idempotencyKey,
        purpose: input.purpose,
        actor
      },
      { now, gate: { initiator: 'ai' } }
    );
    result = fromSend(r, input.channel);
  }

  if (result.messageId) {
    await tx
      .update(messages)
      .set({ sourceRunId: input.runId ?? null, sourceRecipe: input.recipe })
      .where(eq(messages.id, result.messageId));
  }
  await emitEvent(tx, {
    name: result.status === 'blocked' ? 'message.blocked' : 'message.sent',
    tenantId: svc.tenantId,
    actor: { type: 'automation', id: input.recipe },
    correlationId: input.correlationId,
    payload: {
      origin: 'service-api',
      contactId: input.contactId,
      channel: input.channel,
      messageId: result.messageId,
      status: result.status,
      reason: result.reason
    }
  });
  return result;
}

function fromSend(
  r:
    | { status: 'sent'; messageId: string }
    | { status: 'blocked'; reason: string; retryAt?: Date }
    | { status: 'failed'; messageId: string; errorCode: string },
  channel: 'sms' | 'email'
): ServiceSendResult {
  if (r.status === 'blocked') return denied(r.reason, channel, r.retryAt, 'blocked');
  return {
    decision: 'allowed',
    reason: null,
    reasonText: null,
    retryAt: null,
    ruleVersion: GATE_RULES_VERSION,
    status: r.status,
    messageId: r.messageId,
    ...(r.status === 'failed' ? { errorCode: r.errorCode } : {})
  };
}

