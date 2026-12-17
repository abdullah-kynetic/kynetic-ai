import { and, eq, gte, inArray, isNull, ne, sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import {
  contacts,
  emailBroadcastRecipients,
  emailSoftBounces,
  emailSuppressions,
  integrations,
  messages
} from '../db/schema';
import {
  blocksStream,
  type EmailStream,
  type SuppressionRow,
  classifyBounce,
  SOFT_BOUNCE_WINDOW_DAYS,
  softBouncesPromote
} from './suppression-rules';
import { revokeConsent } from '../consent';
import { emitEvent } from '../events';
import { registerWebhookProcessor } from '../webhooks';
import { withTenant } from '../tenancy';
import { evaluateStream, recordStreamCounts, type StreamDelta } from './stream-health';
import type { VerifiedEmailEvent } from '../adapters/email/types';
import { emitAddressExit } from './exit-events';

export const RESEND_SOURCE = 'resend';
// An event with no bounce type keeps the pre-6-04 behavior: suppress at once.
const LEGACY_BOUNCE_TYPE = 'Permanent';

const STATUS = {
  delivered: 'delivered',
  bounced: 'bounced',
  complained: 'complained'
} as const;

/**
 * Applies one verified Resend event (F-30, F-35): message status, address suppression, a complaint
 * as an email opt-out, and the tenant's `email` integration health (F-62). The tenant comes from
 * our own messages row; an email with no such row (a magic link, say) has no tenant and is a no-op.
 */
export async function applyEmailEvent(
  evt: VerifiedEmailEvent,
  opts: { db?: Db; now?: Date } = {}
): Promise<'applied' | 'unattributed'> {
  const db = opts.db ?? getWorkerDb();
  const now = (opts.now ?? new Date()).toISOString();
  const rows = await db.execute<{ t: string | null }>(
    sql`select email_message_tenant(${evt.providerId}) as t`
  );
  const tenantId = rows[0]?.t;
  if (!tenantId) return 'unattributed';

  const broadcastDelta = await withTenant(
    { tenantId, role: 'system' },
    async (tx): Promise<StreamDelta | null> => {
      const updated = await tx
        .update(messages)
        .set({
          status: STATUS[evt.kind],
          deliveredAt: evt.kind === 'delivered' ? now : undefined,
          errorCode: evt.kind === 'delivered' ? undefined : evt.kind
        })
        .where(
          and(
            eq(messages.provider, 'resend'),
            eq(messages.providerMessageId, evt.providerId),
            // a late "delivered" never overwrites a bounce or complaint
            ne(messages.status, 'bounced'),
            ne(messages.status, 'complained'),
            // a repeated event changes nothing, so counts are never doubled (SPEC-6-02)
            ne(messages.status, STATUS[evt.kind])
          )
        )
        .returning({ id: messages.id, broadcastId: messages.broadcastId });

      // SPEC-6-04: a hard bounce or complaint suppresses at once; a soft bounce only counts, and the
      // third inside the window suppresses. Any bounce with no type is soft, but three of them still do.
      let suppress =
        evt.kind === 'complained' ||
        (evt.kind === 'bounced' && classifyBounce(evt.bounceType ?? LEGACY_BOUNCE_TYPE) === 'hard');
      if (evt.kind === 'bounced' && !suppress) {
        await tx.insert(emailSoftBounces).values({
          tenantId,
          address: evt.address,
          providerMessageId: evt.providerId,
          code: evt.bounceType ?? null,
          occurredAt: now
        });
        const since = new Date(
          new Date(now).getTime() - SOFT_BOUNCE_WINDOW_DAYS * 86_400_000
        ).toISOString();
        const seen = await tx
          .select({ at: emailSoftBounces.occurredAt })
          .from(emailSoftBounces)
          .where(
            and(eq(emailSoftBounces.address, evt.address), gte(emailSoftBounces.occurredAt, since))
          );
        suppress = softBouncesPromote(
          seen.map((r) => new Date(r.at)),
          new Date(now)
        );
      }
      if (suppress) {
        await tx
          .insert(emailSuppressions)
          .values({
            tenantId,
            address: evt.address,
            reason: evt.kind,
            scope: 'all',
            source: 'provider',
            providerMessageId: evt.providerId
          })
          .onConflictDoUpdate({
            target: [emailSuppressions.tenantId, emailSuppressions.address],
            // complained beats everything; any provider bounce lifts a marketing-only row to scope all
            set: {
              reason: sql`case when email_suppressions.reason = 'complained' or excluded.reason = 'complained' then 'complained' else email_suppressions.reason end`,
              scope: 'all',
              updatedAt: now
            }
          });
        // SPEC-6-03: a suppressed address ends any email sequence for its contacts.
        await emitAddressExit(tx, {
          tenantId,
          address: evt.address,
          name: 'email.suppressed',
          reason: evt.kind
        });
      }

      if (evt.kind === 'complained') {
        const matches = await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(
            and(
              isNull(contacts.deletedAt),
              sql`(${contacts.primaryEmail} = ${evt.address} or ${evt.address} = any(${contacts.emails}))`
            )
          );
        for (const c of matches) {
          await revokeConsent(
            { tenantId, role: 'system' },
            {
              contactId: c.id,
              channel: 'email',
              source: 'email_link',
              capturedText: 'spam complaint'
            },
            { tx }
          );
        }
      }

      const failed = evt.kind !== 'delivered';
      await tx
        .insert(integrations)
        .values({
          tenantId,
          kind: 'email',
          status: failed ? 'degraded' : 'ok',
          lastSuccessAt: failed ? undefined : now,
          lastErrorAt: failed ? now : undefined,
          lastError: failed ? evt.kind : undefined,
          errorCount: failed ? 1 : 0
        })
        .onConflictDoUpdate({
          target: [integrations.tenantId, integrations.kind],
          set: failed
            ? {
                status: 'degraded',
                lastErrorAt: now,
                lastError: evt.kind,
                errorCount: sql`${integrations.errorCount} + 1`
              }
            : { lastSuccessAt: now }
        });

      // SPEC-6-02 section 2 (E-12): a broadcast email moves its recipient row and the marketing stream counts.
      const fromBroadcast = updated.filter((m) => m.broadcastId);
      let delta: StreamDelta | null = null;
      if (fromBroadcast.length) {
        await tx
          .update(emailBroadcastRecipients)
          .set({ status: STATUS[evt.kind] })
          .where(
            and(
              inArray(
                emailBroadcastRecipients.messageId,
                fromBroadcast.map((m) => m.id)
              ),
              evt.kind === 'delivered'
                ? eq(emailBroadcastRecipients.status, 'sent')
                : inArray(emailBroadcastRecipients.status, ['sent', 'delivered'])
            )
          );
        const n = fromBroadcast.length;
        delta =
          evt.kind === 'delivered'
            ? { delivered: n }
            : evt.kind === 'complained'
              ? { complained: n }
              : classifyBounce(evt.bounceType ?? LEGACY_BOUNCE_TYPE) === 'hard'
                ? { hardBounced: n }
                : { softBounced: n };
      }

      for (const m of updated) {
        await emitEvent(tx, {
          name: 'message.status_changed',
          tenantId,
          actor: { type: 'system' },
          payload: {
            messageId: m.id,
            channel: 'email',
            status: STATUS[evt.kind]
          }
        });
      }
      return delta;
    },
    { db }
  );
  if (broadcastDelta) {
    // SPEC-6-06: feed the stream counts, then let the deliverability check pause a stream over the line.
    const when = opts.now ?? new Date();
    await recordStreamCounts({ tenantId, role: 'system' }, 'marketing', broadcastDelta, {
      db,
      now: when
    });
    await evaluateStream({ tenantId, role: 'system' }, 'marketing', {
      db,
      now: when
    });
  }
  return 'applied';
}

/**
 * True when this tenant must not email the address on this stream (default `system`).
 * A marketing-scope unsubscribe never blocks the system stream (SPEC-6-04-A5).
 */
export async function isEmailSuppressed(
  tenantId: string,
  address: string,
  opts: { db?: Db; stream?: EmailStream } = {}
): Promise<boolean> {
  const stream = opts.stream ?? 'system';
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [row] = await tx
        .select({
          scope: emailSuppressions.scope,
          reason: emailSuppressions.reason
        })
        .from(emailSuppressions)
        .where(
          and(
            eq(emailSuppressions.tenantId, tenantId),
            eq(emailSuppressions.address, address.trim().toLowerCase())
          )
        )
        .limit(1);
      return blocksStream(row ? (row as SuppressionRow) : null, stream);
    },
    { db: opts.db }
  );
}

/** Call once at worker boot, before the webhook worker starts. */
export function registerResendProcessor(): void {
  registerWebhookProcessor(RESEND_SOURCE, async (event) => {
    await applyEmailEvent(event.payload as VerifiedEmailEvent);
  });
}
