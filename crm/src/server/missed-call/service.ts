import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  calls,
  contacts,
  missedCallTextbacks,
  tenantMissedCallSettings,
  tenants
} from '../db/schema';
import { enqueue } from '../jobs';
import { sendSms } from '../messaging/sms';
import type { SmsProvider } from '../adapters/sms/types';
import { audit } from '../audit';
import type { OutboundGateOpts } from '../outbound';
import { withTenant, type TenantContextInput } from '../tenancy';
import { DEFAULT_MISSED_CALL_BODY, fillMissedCallBody, validateMissedCallBody } from './template';

// SPEC-1-08. One text per caller per window, after a delay, through the gate at send time.
// Consent basis for an unconsented caller is a counsel question (DN-09): until it is answered the
// gate's own no_consent deny applies and the row records why nothing was sent.

export const MISSED_CALL_QUEUE = 'messaging.missed_call';

export type MissedCallSettings = {
  enabled: boolean;
  body: string;
  delaySeconds: number;
  windowMinutes: number;
};

export const MISSED_CALL_DEFAULTS: MissedCallSettings = {
  enabled: false,
  body: DEFAULT_MISSED_CALL_BODY,
  delaySeconds: 60,
  windowMinutes: 240
};

export type MissedCallDeps = {
  db?: Db;
  provider?: SmsProvider;
  now?: Date;
  /** Gate options for the send, e.g. outboundEnabled in tests. */
  gate?: OutboundGateOpts;
  /** Enqueue the delayed job. Tests replace it. */
  schedule?: (tenantId: string, rowId: string, at: Date) => Promise<unknown>;
};

const defaultSchedule = (tenantId: string, rowId: string, at: Date) =>
  enqueue(MISSED_CALL_QUEUE, { tenantId, rowId }, { startAfter: at });

export async function getMissedCallSettings(
  ctx: TenantContextInput,
  db?: Db
): Promise<MissedCallSettings> {
  const [row] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantMissedCallSettings)
        .where(eq(tenantMissedCallSettings.tenantId, ctx.tenantId))
        .limit(1),
    { db }
  );
  if (!row) return MISSED_CALL_DEFAULTS;
  return {
    enabled: row.enabled,
    body: row.body ?? DEFAULT_MISSED_CALL_BODY,
    delaySeconds: row.delaySeconds,
    windowMinutes: row.windowMinutes
  };
}

export type SaveResult = { ok: true } | { ok: false; error: string };

/** Owner and staff only. Validates the text and bounds; audited with before and after. */
export async function saveMissedCallSettings(
  ctx: TenantContextInput,
  input: {
    enabled: boolean;
    body?: string | null;
    delaySeconds?: number;
    windowMinutes?: number;
  },
  db?: Db
): Promise<SaveResult> {
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin') {
    return { ok: false, error: 'Not allowed.' };
  }
  let body: string | null = null;
  if (input.body != null && input.body.trim() !== '') {
    const v = validateMissedCallBody(input.body);
    if (!v.ok) return v;
    body = v.body;
  }
  const delay = input.delaySeconds ?? 60;
  const window = input.windowMinutes ?? 240;
  if (!Number.isInteger(delay) || delay < 0 || delay > 900) {
    return { ok: false, error: 'The delay must be between 0 and 900 seconds.' };
  }
  if (!Number.isInteger(window) || window < 15 || window > 1440) {
    return {
      ok: false,
      error: 'The window must be between 15 and 1440 minutes.'
    };
  }
  await withTenant(
    ctx,
    async (tx) => {
      const [before] = await tx
        .select()
        .from(tenantMissedCallSettings)
        .where(eq(tenantMissedCallSettings.tenantId, ctx.tenantId))
        .limit(1);
      const values = {
        enabled: input.enabled,
        body,
        delaySeconds: delay,
        windowMinutes: window,
        updatedBy: ctx.userId ?? null,
        updatedAt: new Date().toISOString()
      };
      await tx
        .insert(tenantMissedCallSettings)
        .values({ tenantId: ctx.tenantId, ...values })
        .onConflictDoUpdate({
          target: tenantMissedCallSettings.tenantId,
          set: values
        });
      await audit(tx, {
        action: 'missed_call.settings',
        entity: 'tenant_missed_call_settings',
        entityId: ctx.tenantId,
        before: before ?? null,
        after: values
      });
    },
    { db }
  );
  return { ok: true };
}

const windowStart = (at: Date, minutes: number) => {
  const ms = minutes * 60_000;
  return new Date(Math.floor(at.getTime() / ms) * ms);
};

export type DecideResult =
  | { status: 'scheduled'; rowId: string; scheduledFor: Date }
  | { status: 'skipped'; reason: string };

/** The subscriber's body. Idempotent on (tenant, call) and on (tenant, caller, window). */
export async function decideMissedCall(
  ctx: TenantContextInput,
  callId: string,
  deps: MissedCallDeps = {}
): Promise<DecideResult> {
  const settings = await getMissedCallSettings(ctx, deps.db);
  if (!settings.enabled) return { status: 'skipped', reason: 'disabled' };

  const out = await withTenant(
    ctx,
    async (tx) => {
      const [call] = await tx
        .select({
          contactId: calls.contactId,
          startedAt: calls.startedAt,
          direction: calls.direction,
          outcome: calls.outcome
        })
        .from(calls)
        .where(eq(calls.id, callId))
        .limit(1);
      if (!call || call.direction !== 'inbound')
        return { status: 'skipped', reason: 'not_inbound' } as const;
      if (call.outcome !== 'no_answer' && call.outcome !== 'voicemail') {
        return { status: 'skipped', reason: 'answered' } as const;
      }
      const [seen] = await tx
        .select({ id: missedCallTextbacks.id })
        .from(missedCallTextbacks)
        .where(eq(missedCallTextbacks.callId, callId))
        .limit(1);
      if (seen) return { status: 'skipped', reason: 'duplicate_call' } as const;

      const startedAt = new Date(call.startedAt);
      const wStart = windowStart(startedAt, settings.windowMinutes);
      const scheduledFor = new Date(startedAt.getTime() + settings.delaySeconds * 1000);
      let caller = `unknown:${callId}`;
      if (call.contactId) {
        const [c] = await tx
          .select({ phone: contacts.primaryPhoneE164 })
          .from(contacts)
          .where(eq(contacts.id, call.contactId))
          .limit(1);
        if (c?.phone) caller = c.phone;
      }
      const base = {
        tenantId: ctx.tenantId,
        callId,
        callerE164: caller,
        contactId: call.contactId,
        windowStart: wStart.toISOString(),
        scheduledFor: scheduledFor.toISOString()
      };
      // An unknown caller is never created as a contact; staff see a notice from the row.
      if (!call.contactId) {
        await tx
          .insert(missedCallTextbacks)
          .values({ ...base, status: 'skipped', skipReason: 'no_contact' })
          .onConflictDoNothing();
        return { status: 'skipped', reason: 'no_contact' } as const;
      }
      const [row] = await tx
        .insert(missedCallTextbacks)
        .values({ ...base, status: 'scheduled' })
        .onConflictDoNothing()
        .returning({ id: missedCallTextbacks.id });
      if (!row) {
        // Same caller, same window: record the second call as skipped on its own row key.
        await tx
          .insert(missedCallTextbacks)
          .values({
            ...base,
            callerE164: `${caller}#${callId}`,
            status: 'skipped',
            skipReason: 'already_texted'
          })
          .onConflictDoNothing();
        return { status: 'skipped', reason: 'already_texted' } as const;
      }
      return { status: 'scheduled', rowId: row.id, scheduledFor } as const;
    },
    { db: deps.db }
  );
  if (out.status === 'scheduled') {
    await (deps.schedule ?? defaultSchedule)(ctx.tenantId, out.rowId, out.scheduledFor);
  }
  return out;
}

const CANCEL_REASONS = new Set(['opted_out', 'consent_revoked', 'internal_dnc']);
const SKIP_REASONS = new Set(['no_consent', 'unknown_timezone', 'sms_not_approved', 'module_off']);

export type ProcessResult = { status: string; reason?: string };

/** The delayed job. Re-reads settings and runs the gate again, so a STOP during the delay cancels the text. */
export async function processMissedCall(
  ctx: TenantContextInput,
  rowId: string,
  deps: MissedCallDeps & { provider: SmsProvider }
): Promise<ProcessResult> {
  const now = deps.now ?? new Date();
  const settings = await getMissedCallSettings(ctx, deps.db);
  const [row] = await withTenant(
    ctx,
    (tx) => tx.select().from(missedCallTextbacks).where(eq(missedCallTextbacks.id, rowId)).limit(1),
    { db: deps.db }
  );
  if (!row || row.status !== 'scheduled')
    return { status: 'noop', reason: row?.status ?? 'missing' };

  const finish = async (status: string, reason: string | null, messageId?: string) => {
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(missedCallTextbacks)
          .set({ status, skipReason: reason, messageId: messageId ?? null })
          .where(
            and(eq(missedCallTextbacks.id, rowId), eq(missedCallTextbacks.status, 'scheduled'))
          ),
      { db: deps.db }
    );
    return { status, reason: reason ?? undefined };
  };

  if (!settings.enabled) return finish('cancelled', 'disabled');
  if (!row.contactId) return finish('skipped', 'no_contact');

  const [tenant] = await withTenant(
    ctx,
    (tx) =>
      tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, ctx.tenantId)).limit(1),
    { db: deps.db }
  );
  const body = fillMissedCallBody(settings.body, {
    business: tenant?.name ?? 'us'
  });
  const result = await sendSms(
    ctx,
    {
      contactId: row.contactId,
      module: 'missed_call_textback',
      purpose: 'missed_call_textback',
      body,
      idempotencyKey: `missed-call-textback:${row.callId}`,
      actor: { type: 'automation' }
    },
    { provider: deps.provider, now, gate: deps.gate }
  );
  if (result.status === 'sent') return finish('sent', null, result.messageId);
  if (result.status === 'failed') return finish('failed', result.errorCode);
  if (result.reason === 'quiet_hours' && result.retryAt) {
    const windowEnd = new Date(row.windowStart).getTime() + settings.windowMinutes * 60_000;
    if (result.retryAt.getTime() < windowEnd) {
      await withTenant(
        ctx,
        (tx) =>
          tx
            .update(missedCallTextbacks)
            .set({ scheduledFor: result.retryAt!.toISOString() })
            .where(eq(missedCallTextbacks.id, rowId)),
        { db: deps.db }
      );
      await (deps.schedule ?? defaultSchedule)(ctx.tenantId, rowId, result.retryAt);
      return { status: 'rescheduled' };
    }
    return finish('skipped', 'quiet_hours');
  }
  if (CANCEL_REASONS.has(result.reason)) return finish('cancelled', result.reason);
  if (SKIP_REASONS.has(result.reason)) return finish('skipped', result.reason);
  return finish('blocked', result.reason);
}
