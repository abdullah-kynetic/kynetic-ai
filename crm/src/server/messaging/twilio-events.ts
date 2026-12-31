import { and, eq, or, sql } from 'drizzle-orm';
import type { SmsProvider } from '../adapters/sms/types';
import {
  TWILIO_INBOUND_PATH,
  TWILIO_STATUS_PATH,
  twilioInboundFromForm,
  twilioStatusFromForm,
  verifyTwilioForm
} from '../adapters/sms/twilio';
import type { VerifiedInboundSms, VerifiedSmsStatus } from '../adapters/sms/types';
import { recordActivity } from '../activity';
import { addDncEntry, recordConsent, revokeConsent } from '../consent';
import { classifyTwilioError } from '../adapters/sms/twilio-errors';
import { getWorkerDb, type Db } from '../db/client';
import { getEnv } from '../env';
import { contacts, integrations, messages, tenants } from '../db/schema';
import { emitEvent } from '../events';
import type { OutboundGateOpts } from '../outbound';
import { notify } from '../notifications';
import { registerWebhookProcessor, type WebhookProcessor } from '../webhooks';
import { withTenant, type TenantContextInput } from '../tenancy';
import { readSmsCredentials } from './accounts';
import { sendSms } from './sms';
import { defaultReply, loadTemplates } from './templates';
import { currentRun } from '../runs';
import { recordCallerChoiceFromReply } from '../missed-call/caller-choice';

// F-74, F-30, SECURITY 3.3. The routes verify the signature and store the event; this processor
// runs in the worker. The tenant comes from our own number mapping (SECURITY 3.6 item 6).

export const TWILIO_SOURCE = 'twilio';

export type VerifiedTwilioPayload =
  | { kind: 'status'; event: VerifiedSmsStatus }
  | { kind: 'inbound'; event: VerifiedInboundSms };

/**
 * SPEC-1-04-A5 and OQ-1-04-1 (default): a post signed by a client's own Twilio subaccount cannot be
 * checked in the web app, because only the worker can read that client's auth token. The route
 * stores it as unverified; the worker checks it with the client's token and drops it on a mismatch.
 */
export type UnverifiedTwilioPayload = {
  kind: 'unverified';
  route: 'status' | 'inbound';
  rawBody: string;
  signature: string;
};

export type TwilioEventPayload = VerifiedTwilioPayload | UnverifiedTwilioPayload;

/** The verified event, or null when the client's token did not sign this post. */
export function verifyUnverifiedPost(
  post: UnverifiedTwilioPayload,
  authToken: string,
  publicBaseUrl: string
): VerifiedTwilioPayload | null {
  const path = post.route === 'status' ? TWILIO_STATUS_PATH : TWILIO_INBOUND_PATH;
  const form = verifyTwilioForm(authToken, publicBaseUrl, path, post.rawBody, post.signature);
  if (!form) return null;
  try {
    return post.route === 'status'
      ? { kind: 'status', event: twilioStatusFromForm(form) }
      : { kind: 'inbound', event: twilioInboundFromForm(form) };
  } catch {
    return null;
  }
}

const FREE_TEXT_OPT_OUT =
  /\b(do not|don'?t|stop)\s+(contact|text|message|call)\b|\bleave me alone\b|\bremove me\b/i;

async function tenantForNumber(db: Db, e164: string | undefined): Promise<string | null> {
  if (!e164) return null;
  const rows = await db.execute<{ tenant_id: string }>(
    sql`SELECT tenant_id FROM phone_number_tenant_lookup(${e164})`
  );
  return rows[0]?.tenant_id ?? null;
}

export type TwilioProcessorDeps = {
  provider: SmsProvider;
  db?: Db;
  gate?: OutboundGateOpts;
  /** The client's own auth token, read in the worker. Defaults to the stored subaccount token. */
  clientToken?: (ctx: TenantContextInput, db: Db) => Promise<string | null>;
  publicBaseUrl?: string;
};

const storedClientToken = async (ctx: TenantContextInput, db: Db) =>
  (await readSmsCredentials(ctx, db))?.authToken ?? null;

/** S3-12: `consent.changed` goes out alongside `consent.revoked` and `consent.restored`. Ids only. */
async function emitConsentChanged(
  tx: Parameters<typeof emitEvent>[0],
  tenantId: string,
  contactId: string,
  change: 'revoked' | 'restored'
) {
  await emitEvent(tx, {
    name: 'consent.changed',
    tenantId,
    actor: { type: 'system' },
    payload: { contactId, channel: 'sms', change }
  });
}

export function createTwilioProcessor(deps: TwilioProcessorDeps): WebhookProcessor {
  const db = () => deps.db ?? getWorkerDb();
  return async (row) => {
    let payload = row.payload as TwilioEventPayload;
    const ourNumber =
      payload.kind === 'unverified'
        ? (new URLSearchParams(payload.rawBody).get(payload.route === 'inbound' ? 'To' : 'From') ??
          undefined)
        : payload.kind === 'inbound'
          ? payload.event.toE164
          : payload.event.fromE164;
    const tenantId = await tenantForNumber(db(), ourNumber);
    // A number we do not own (released or never ours) maps to no tenant; nothing to apply.
    if (!tenantId) return;
    const ctx: TenantContextInput = { tenantId, role: 'system' };
    if (payload.kind === 'unverified') {
      const token = await (deps.clientToken ?? storedClientToken)(ctx, db());
      const verified = token
        ? verifyUnverifiedPost(payload, token, deps.publicBaseUrl ?? getEnv().APP_BASE_URL)
        : null;
      if (!verified) {
        // Not signed by the client's own account: dropped. Ids only in the log.
        console.warn(
          JSON.stringify({
            level: 'warn',
            msg: 'twilio post failed the client signature check',
            webhookEventId: row.id
          })
        );
        return;
      }
      payload = verified;
    }
    if (payload.kind === 'status') await applyStatus(ctx, payload.event, db());
    else await applyInbound(ctx, payload.event, deps, db());
  };
}

export function registerTwilioProcessor(deps: TwilioProcessorDeps): void {
  registerWebhookProcessor(TWILIO_SOURCE, createTwilioProcessor(deps));
}

export async function applyStatus(ctx: TenantContextInput, ev: VerifiedSmsStatus, db: Db) {
  await withTenant(
    ctx,
    async (tx) => {
      const [msg] = await tx
        .select({ id: messages.id, status: messages.status, contactId: messages.contactId })
        .from(messages)
        .where(and(eq(messages.provider, 'twilio'), eq(messages.providerMessageId, ev.providerId)))
        .limit(1);
      if (!msg) return;
      const next = ev.status === 'undelivered' ? 'failed' : ev.status;
      // A late "sent" must not undo "delivered", and a final state is not rewritten.
      if (msg.status === next || msg.status === 'delivered' || msg.status === 'failed') return;
      const now = new Date().toISOString();
      const klass = next === 'failed' ? classifyTwilioError(ev.errorCode) : null;
      await tx
        .update(messages)
        .set({
          status: next,
          ...(next === 'delivered' ? { deliveredAt: now } : {}),
          ...(next === 'failed'
            ? { errorCode: ev.errorCode ?? ev.status, errorMessage: `Twilio ${ev.status}` }
            : {})
        })
        .where(eq(messages.id, msg.id));
      if (ev.segments) {
        await tx.execute(sql`UPDATE messages SET segments = ${ev.segments} WHERE id = ${msg.id}`);
      }
      if (klass) {
        await tx.execute(
          sql`UPDATE messages SET error_class = ${klass.cls}, error_message = ${klass.reason} WHERE id = ${msg.id}`
        );
        // A carrier-level "recipient opted out" becomes our block too (SPEC-1-05 A4, SPEC-1-06 A6).
        if (klass.cls === 'opted_out' && msg.contactId) {
          await revokeConsent(
            ctx,
            {
              contactId: msg.contactId,
              channel: 'sms',
              source: 'carrier_block',
              capturedText: 'carrier 21610'
            },
            { tx }
          );
          await emitEvent(tx, {
            name: 'consent.revoked',
            tenantId: ctx.tenantId,
            actor: { type: 'system' },
            payload: { contactId: msg.contactId, channel: 'sms' }
          });
          await emitConsentChanged(tx, ctx.tenantId, msg.contactId, 'revoked');
        }
      }
      if (next === 'failed') {
        await tx
          .update(integrations)
          .set({
            lastErrorAt: now,
            lastError: `sms ${ev.errorCode ?? ev.status}`,
            errorCount: sql`${integrations.errorCount} + 1`
          })
          .where(and(eq(integrations.tenantId, ctx.tenantId), eq(integrations.kind, 'sms')));
      }
      await recordActivity(tx, {
        contactId: msg.contactId,
        type: 'sms',
        refTable: 'messages',
        refId: msg.id,
        summary:
          next === 'delivered' ? 'Text delivered' : next === 'failed' ? 'Text failed' : 'Text sent',
        actor: { type: 'system' }
      });
      await emitEvent(tx, {
        name: 'message.status_changed',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { messageId: msg.id, status: next }
      });
    },
    { db }
  );
}

async function applyInbound(
  ctx: TenantContextInput,
  ev: VerifiedInboundSms,
  deps: TwilioProcessorDeps,
  db: Db
) {
  const reply = await withTenant(
    ctx,
    async (tx) => {
      const matches = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            sql`${contacts.deletedAt} IS NULL AND ${contacts.mergedIntoId} IS NULL`,
            or(
              eq(contacts.primaryPhoneE164, ev.fromE164),
              sql`${ev.fromE164} = ANY(${contacts.phones})`
            )
          )
        );
      // Two contacts on one number: store as ambiguous and link to neither (SPEC-1-04).
      const ambiguous = matches.length > 1;
      const contactId = ambiguous ? null : (matches[0]?.id ?? null);
      const matchState = ambiguous ? 'ambiguous' : contactId ? 'matched' : 'unknown_sender';
      const [stored] = await tx
        .insert(messages)
        .values({
          tenantId: ctx.tenantId,
          contactId,
          channel: 'sms',
          direction: 'inbound',
          actorType: 'system',
          fromAddress: ev.fromE164,
          toAddress: ev.toE164,
          body: ev.body,
          provider: 'twilio',
          providerMessageId: ev.providerId,
          status: 'received',
          deliveredAt: new Date().toISOString(),
          runId: currentRun()?.runId ?? null
        })
        .onConflictDoNothing()
        .returning({ id: messages.id });
      if (stored) {
        await tx.execute(
          sql`UPDATE messages SET match_state = ${matchState}, num_media = ${ev.numMedia ?? 0},
                media = ${ev.mediaUrls?.length ? JSON.stringify(ev.mediaUrls.map((u) => ({ providerUrl: u }))) : null}::jsonb
              WHERE id = ${stored.id}`
        );
      }
      // Already stored: a redelivered job must not revoke or reply twice.
      if (!stored) return null;

      await recordActivity(tx, {
        contactId,
        type: 'sms',
        refTable: 'messages',
        refId: stored.id,
        summary: 'Text received',
        actor: { type: 'system' }
      });
      await emitEvent(tx, {
        name: 'message.received',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { messageId: stored.id, contactId }
      });
      // Missed-call text-back: a clear TEXT, MESSAGE or CALL reply is recorded as the caller's choice.
      if (contactId) await recordCallerChoiceFromReply(tx, contactId, ev.body ?? '');

      const [tenant] = await tx
        .select({ name: tenants.name, phone: tenants.transferNumberE164 })
        .from(tenants)
        .where(eq(tenants.id, ctx.tenantId))
        .limit(1);
      const business = tenant?.name ?? 'us';
      const templates = await loadTemplates(tx, ctx.tenantId);
      // The reply goes to one contact; an ambiguous sender gets none.
      const replyContact = ambiguous ? null : (matches[0]?.id ?? null);
      // Loop control: the same reply to the same number within 60 seconds is not sent twice.
      const recentReply = async (body: string) =>
        (
          await tx.execute(
            sql`SELECT 1 FROM messages WHERE tenant_id = ${ctx.tenantId} AND direction = 'outbound'
                AND to_address = ${ev.fromE164} AND body = ${body} AND created_at > now() - interval '60 seconds' LIMIT 1`
          )
        ).length > 0;

      if (ev.isStop) {
        // STOP revokes SMS only (SECURITY 3.3), in the transaction that stores the message.
        for (const c of matches) {
          await revokeConsent(
            ctx,
            {
              contactId: c.id,
              channel: 'sms',
              source: 'sms_keyword',
              capturedText: ev.body.trim()
            },
            { tx }
          );
          await emitEvent(tx, {
            name: 'consent.revoked',
            tenantId: ctx.tenantId,
            actor: { type: 'system' },
            payload: { contactId: c.id, channel: 'sms' }
          });
          await emitConsentChanged(tx, ctx.tenantId, c.id, 'revoked');
        }
        // A number with no contact yet: block it by number so a later contact is not texted.
        if (!matches.length) {
          await addDncEntry(ctx, { e164: ev.fromE164, source: 'opt_out' }, { tx });
        }
        const body = templates.stop ?? defaultReply('stop', business);
        return replyContact && !(await recentReply(body))
          ? { contactId: replyContact, body }
          : null;
      }
      if (ev.isStart) {
        // START lifts an opt-out only. Consent returns only if express consent existed before the
        // opt-out; a person who never consented stays without consent (SPEC-1-06 A3).
        for (const c of matches) {
          const prior = await tx.execute<{
            wording_version: string | null;
            captured_text: string | null;
          }>(
            sql`SELECT wording_version, captured_text FROM consents
                WHERE tenant_id = ${ctx.tenantId} AND contact_id = ${c.id} AND channel = 'sms'
                  AND kind = 'express_written' ORDER BY captured_at DESC LIMIT 1`
          );
          const optedOut = await tx.execute(
            sql`SELECT 1 FROM consents WHERE tenant_id = ${ctx.tenantId} AND contact_id = ${c.id}
                AND channel = 'sms' AND kind = 'opt_out' LIMIT 1`
          );
          if (prior[0] && optedOut.length) {
            await recordConsent(
              ctx,
              {
                contactId: c.id,
                channel: 'sms',
                source: 'sms_keyword_start',
                capturedText: prior[0].captured_text ?? 'Replied START',
                wordingVersion: prior[0].wording_version ?? undefined
              },
              { tx }
            );
            await emitEvent(tx, {
              name: 'consent.restored',
              tenantId: ctx.tenantId,
              actor: { type: 'system' },
              payload: { contactId: c.id, channel: 'sms' }
            });
            await emitConsentChanged(tx, ctx.tenantId, c.id, 'restored');
          }
        }
        await tx.execute(
          sql`UPDATE dnc_entries SET removed_at = now()
              WHERE tenant_id = ${ctx.tenantId} AND e164 = ${ev.fromE164} AND source = 'opt_out' AND removed_at IS NULL`
        );
        const body = templates.start ?? defaultReply('start', business);
        return replyContact && !(await recentReply(body))
          ? { contactId: replyContact, body }
          : null;
      }
      if (ev.isHelp) {
        const body = templates.help ?? defaultReply('help', business, tenant?.phone);
        return replyContact && !(await recentReply(body))
          ? { contactId: replyContact, body }
          : null;
      }
      if (FREE_TEXT_OPT_OUT.test(ev.body)) {
        await recordActivity(tx, {
          contactId,
          type: 'system',
          summary: 'Text may be an opt-out request: review',
          actor: { type: 'system' },
          meta: { flaggedForReview: true, messageId: stored.id }
        });
        await notify(tx, {
          type: 'action_needed',
          title: 'A contact may have asked not to be contacted',
          body: 'A text reply reads like an opt-out. Review it and record it if so.'
        });
      }
      return null;
    },
    { db }
  );

  if (!reply) return;
  try {
    await sendSms(
      ctx,
      {
        contactId: reply.contactId,
        module: 'alex_core',
        body: reply.body,
        idempotencyKey: `reply:${ev.providerId}`,
        purpose: ev.isStop ? 'opt_out_confirmation' : ev.isStart ? 'start_reply' : 'help_reply',
        actor: { type: 'system' },
        replyToInbound: true
      },
      { provider: deps.provider, gate: deps.gate }
    );
  } catch (e) {
    // The opt-out is already recorded; Twilio also confirms STOP at carrier level.
    console.error(JSON.stringify({ level: 'error', msg: 'sms reply failed', error: String(e) }));
  }
}
