import { eq } from 'drizzle-orm';
import type { SmsProvider } from '../adapters/sms/types';
import type { Db } from '../db/client';
import { approvals } from '../db/schema';
import { AppError } from '../errors';
import { sendEmailToContact, type SendEmailResult } from '../messaging/email';
import { sendSms, type SendSmsResult } from '../messaging/sms';
import type { OutboundGateOpts } from '../outbound/types';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-4-08 section 6. A person sends a message draft that was approved. The approval authorizes the
// words, never the delivery: the send still goes through the outbound gate, which can refuse it
// (opt-out, quiet hours, outbound off). Agents never reach this file (SPEC-4-07-A7).

type Draft = {
  action: 'send_message';
  contactId: string;
  channel: 'sms' | 'email';
  body: string;
  subject?: string;
};

export async function sendApprovedDraft(
  ctx: TenantContextInput,
  approvalId: string,
  deps: { db?: Db; sms: SmsProvider; now?: Date; gate?: OutboundGateOpts }
): Promise<SendSmsResult | SendEmailResult> {
  const row = await withTenant(
    ctx,
    async (tx) => {
      const [a] = await tx.select().from(approvals).where(eq(approvals.id, approvalId)).limit(1);
      return a ?? null;
    },
    { db: deps.db }
  );
  if (!row) throw new AppError('NOT_FOUND');
  if (row.status !== 'approved') throw new AppError('CONFLICT', { message: 'Not approved.' });
  const draft = {
    ...(row.payload as Record<string, unknown>),
    ...(row.editedPayload as Record<string, unknown> | null)
  } as Draft;
  if (draft.action !== 'send_message')
    throw new AppError('CONFLICT', { message: 'Not a message.' });
  const actor = ctx.userId
    ? { type: 'user' as const, id: ctx.userId }
    : { type: 'system' as const };
  const base = {
    contactId: draft.contactId,
    module: 'quotes' as const,
    body: draft.body,
    idempotencyKey: `approval:${row.id}`,
    purpose: 'approved_draft',
    actor
  };
  if (draft.channel === 'email') {
    return sendEmailToContact(
      ctx,
      { ...base, subject: draft.subject ?? '' },
      {
        now: deps.now,
        gate: deps.gate
      }
    );
  }
  return sendSms(ctx, base, { provider: deps.sms, now: deps.now, gate: deps.gate });
}
