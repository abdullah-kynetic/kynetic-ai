import { eq, sql } from 'drizzle-orm';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import type { Db } from '../db/client';
import { collectionActions, collectionCases, invoiceLinks, invoices } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { getSmsProvider, sendEmailToContact, sendSms } from '../messaging';
import type { OutboundGateOpts } from '../outbound';
import { newLinkToken } from '../quotes/links';
import { withTenant, type TenantContextInput } from '../tenancy';
import { LINK_PLACEHOLDER, OPEN_INVOICE, readPolicy, scheduleNext } from './service';
import { bannedPhrasesIn } from './templates';

// SPEC-3-09 sections 6 and 7. The only place a collections reminder leaves the portal. Immediately before
// sending it re-reads the action, the case and the invoice: a payment, a pause or a dispute since the
// draft cancels the send. The caps are checked here too. The message itself goes through sendSms or
// sendEmailToContact, which run the outbound gate (consent, DNC, quiet hours, OUTBOUND_ENABLED) at send
// time; a gate refusal is stored as `blocked` with the time to try again, never dropped.

export type CollectionsSendDeps = {
  db?: Db;
  now?: Date;
  gate?: OutboundGateOpts;
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider;
  flagEnabled?: boolean;
};

export type CollectionsSendResult =
  | 'sent'
  | 'blocked'
  | 'failed'
  | 'cancelled'
  | 'not_ready'
  | 'flag_off';

const DAY = 86_400_000;
const CLAIM_MS = 15 * 60_000;

/** Sends one approved (or blocked, due for retry) reminder. Safe to call twice: the second is a no-op. */
export async function sendCollectionAction(
  tenantId: string,
  actionId: string,
  deps: CollectionsSendDeps = {}
): Promise<CollectionsSendResult> {
  if (!(deps.flagEnabled ?? getEnv().COLLECTIONS_SEND_ENABLED)) return 'flag_off';
  const now = deps.now ?? new Date();
  const ctx: TenantContextInput = { tenantId, role: 'system' };

  const prep = await withTenant(
    ctx,
    async (tx) => {
      const [a] = await tx
        .select()
        .from(collectionActions)
        .where(eq(collectionActions.id, actionId))
        .for('update')
        .limit(1);
      // `sending` is a claim held by another call; it is only taken over once its retry time has passed.
      const staleClaim =
        a?.status === 'sending' && (!a.retryAt || Date.parse(a.retryAt) <= now.getTime());
      if (!a || (a.status !== 'approved' && a.status !== 'blocked' && !staleClaim))
        return 'not_ready' as const;
      const [c] = await tx
        .select()
        .from(collectionCases)
        .where(eq(collectionCases.id, a.caseId))
        .for('update')
        .limit(1);
      const [inv] = c
        ? await tx.select().from(invoices).where(eq(invoices.id, c.invoiceId)).limit(1)
        : [];
      const cancel = async (reason: string) => {
        await tx
          .update(collectionActions)
          .set({ status: 'cancelled', gateDecision: { status: 'cancelled', reason } })
          .where(eq(collectionActions.id, actionId));
        if (reason === 'paid')
          await emitEvent(tx, {
            name: 'collections.send_cancelled_paid',
            tenantId,
            actor: { type: 'system' },
            payload: { actionId, caseId: a.caseId }
          });
        return 'cancelled' as const;
      };
      if (!c || c.status !== 'open') return cancel('case_not_open');
      if (
        !inv ||
        !inv.contactId ||
        !(OPEN_INVOICE as readonly string[]).includes(inv.status) ||
        inv.totalMinor - inv.amountPaidMinor <= 0
      )
        return cancel('paid');
      const policy = await readPolicy(tx);
      if (c.remindersSent >= policy.maxReminders) return cancel('cap_reached');
      if (c.lastSentAt) {
        const earliest = new Date(Date.parse(c.lastSentAt) + policy.minDaysBetween * DAY);
        if (now < earliest) {
          await tx
            .update(collectionActions)
            .set({
              status: 'blocked',
              retryAt: earliest.toISOString(),
              gateDecision: { status: 'blocked', reason: 'cadence_cap' }
            })
            .where(eq(collectionActions.id, actionId));
          return 'blocked' as const;
        }
      }
      if (bannedPhrasesIn(a.body).length) return cancel('banned_phrase');
      // Claim the send so a second call made at the same time stops at the check above.
      await tx
        .update(collectionActions)
        .set({ status: 'sending', retryAt: new Date(now.getTime() + CLAIM_MS).toISOString() })
        .where(eq(collectionActions.id, actionId));
      const { token, tokenHash } = newLinkToken();
      await tx.insert(invoiceLinks).values({
        tenantId,
        invoiceId: inv.id,
        tokenHash,
        expiresAt: new Date(now.getTime() + 365 * DAY).toISOString()
      });
      const url = `${getEnv().APP_BASE_URL.replace(/\/$/, '')}/i/${token}`;
      return {
        action: a,
        contactId: inv.contactId,
        subject: `Reminder: invoice ${inv.number ?? ''}`.trim(),
        text: a.body.replaceAll(LINK_PLACEHOLDER, url)
      };
    },
    { db: deps.db }
  );
  if (typeof prep === 'string') return prep;

  const common = {
    contactId: prep.contactId,
    module: 'collections' as const,
    purpose: 'collections_reminder',
    idempotencyKey: `collections:${actionId}`,
    actor: { type: 'system' as const }
  };
  const result =
    prep.action.channel === 'sms'
      ? await sendSms(
          ctx,
          { ...common, body: prep.text },
          { provider: deps.smsProvider ?? getSmsProvider(), now, gate: deps.gate }
        )
      : await sendEmailToContact(
          ctx,
          { ...common, subject: prep.subject, body: prep.text },
          { provider: deps.emailProvider, now, gate: deps.gate }
        );

  return withTenant(
    ctx,
    async (tx) => {
      if (result.status === 'sent') {
        await tx
          .update(collectionActions)
          .set({
            status: 'sent',
            sentAt: now.toISOString(),
            retryAt: null,
            providerMessageId: result.messageId,
            gateDecision: { status: 'sent' }
          })
          .where(eq(collectionActions.id, actionId));
        await tx
          .update(collectionCases)
          .set({
            remindersSent: sql`${collectionCases.remindersSent} + 1`,
            lastSentAt: now.toISOString(),
            updatedAt: sql`now()`
          })
          .where(eq(collectionCases.id, prep.action.caseId));
        await scheduleNext(tx, prep.action.caseId);
        await emitEvent(tx, {
          name: 'collections.reminder_sent',
          tenantId,
          actor: { type: 'system' },
          payload: { actionId, caseId: prep.action.caseId, step: prep.action.step }
        });
        return 'sent' as const;
      }
      if (result.status === 'blocked') {
        await tx
          .update(collectionActions)
          .set({
            status: 'blocked',
            retryAt: (result.retryAt ?? new Date(now.getTime() + DAY)).toISOString(),
            gateDecision: { status: 'blocked', reason: result.reason }
          })
          .where(eq(collectionActions.id, actionId));
        return 'blocked' as const;
      }
      await tx
        .update(collectionActions)
        .set({ status: 'failed', gateDecision: { status: 'failed', reason: result.errorCode } })
        .where(eq(collectionActions.id, actionId));
      return 'failed' as const;
    },
    { db: deps.db }
  );
}
