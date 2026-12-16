import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { heldSends } from '../db/schema';
import { getEnv } from '../env';
import { enqueue } from '../jobs';
import { sendSms, type SendSmsRequest, type SendSmsResult } from '../messaging/sms';
import type { SmsProvider } from '../adapters/sms/types';
import { withTenant, type TenantContextInput } from '../tenancy';
import type { OutboundGateOpts } from '../outbound';

// SPEC-1-09. Only a quiet-hours deny with a retryAt is held; every other deny stays final, and the
// release re-runs the whole gate, so consent withdrawn while a text waits cancels it.

export const HELD_QUEUE = 'messaging.held_send';
export const HELD_EXPIRY_MS = 24 * 3_600_000;

export type SendOrHoldResult = SendSmsResult | { status: 'held'; heldId: string; releaseAt: Date };

type Deps = {
  provider: SmsProvider;
  now?: Date;
  gate?: OutboundGateOpts;
  db?: Db;
  /** Tests pass false or a spy; production enqueues the delayed job. */
  schedule?: (ctx: TenantContextInput, heldId: string, releaseAt: Date) => Promise<unknown>;
  enabled?: boolean;
};

const defaultSchedule: NonNullable<Deps['schedule']> = (ctx, heldId, releaseAt) =>
  enqueue(HELD_QUEUE, { tenantId: ctx.tenantId, heldId }, { startAfter: releaseAt });

/** Sends through the gate; a quiet-hours block becomes a held send when HELD_SENDS_ENABLED is on. */
export async function sendOrHoldSms(
  ctx: TenantContextInput,
  req: SendSmsRequest,
  deps: Deps
): Promise<SendOrHoldResult> {
  const now = deps.now ?? new Date();
  const result = await sendSms(ctx, req, deps);
  const enabled = deps.enabled ?? getEnv().HELD_SENDS_ENABLED;
  if (
    !enabled ||
    result.status !== 'blocked' ||
    result.reason !== 'quiet_hours' ||
    !result.retryAt
  ) {
    return result;
  }
  const releaseAt = result.retryAt;
  const [row] = await withTenant(
    ctx,
    (tx) =>
      tx
        .insert(heldSends)
        .values({
          tenantId: ctx.tenantId,
          contactId: req.contactId,
          module: req.module,
          purpose: req.purpose ?? null,
          body: req.body,
          idempotencyKey: req.idempotencyKey,
          releaseAt: releaseAt.toISOString(),
          expiresAt: new Date(now.getTime() + HELD_EXPIRY_MS).toISOString(),
          reason: 'quiet_hours'
        })
        .onConflictDoNothing({
          target: [heldSends.tenantId, heldSends.idempotencyKey]
        })
        .returning({ id: heldSends.id }),
    { db: deps.db }
  );
  // A duplicate hold (same idempotency key) already has its job.
  if (!row) return result;
  await (deps.schedule ?? defaultSchedule)(ctx, row.id, releaseAt);
  return { status: 'held', heldId: row.id, releaseAt };
}

export type ReleaseResult =
  | { status: 'released'; messageId: string }
  | {
      status: 'expired' | 'cancelled' | 'failed' | 'skipped' | 'rescheduled';
      reason?: string;
    };

/** The job handler. Safe to run twice: only a row still `held` is acted on. */
export async function releaseHeldSend(
  ctx: TenantContextInput,
  heldId: string,
  deps: Deps
): Promise<ReleaseResult> {
  const now = deps.now ?? new Date();
  const [row] = await withTenant(
    ctx,
    (tx) => tx.select().from(heldSends).where(eq(heldSends.id, heldId)).limit(1),
    { db: deps.db }
  );
  if (!row || row.status !== 'held') return { status: 'skipped', reason: row?.status ?? 'missing' };
  const setStatus = (status: string, reason: string) =>
    withTenant(
      ctx,
      (tx) =>
        tx
          .update(heldSends)
          .set({ status, reason })
          .where(and(eq(heldSends.id, heldId), eq(heldSends.status, 'held'))),
      { db: deps.db }
    );

  if (new Date(row.expiresAt) <= now) {
    await setStatus('expired', 'expired');
    return { status: 'expired' };
  }
  const result = await sendSms(
    ctx,
    {
      contactId: row.contactId,
      module: row.module as SendSmsRequest['module'],
      purpose: row.purpose ?? undefined,
      body: row.body,
      idempotencyKey: row.idempotencyKey
    },
    { ...deps, now }
  );
  if (result.status === 'sent') {
    await setStatus('released', 'sent');
    return { status: 'released', messageId: result.messageId };
  }
  if (result.status === 'failed') {
    await setStatus('failed', result.errorCode);
    return { status: 'failed', reason: result.errorCode };
  }
  if (result.status === 'blocked') {
    if (result.reason === 'quiet_hours' && result.retryAt) {
      await withTenant(
        ctx,
        (tx) =>
          tx
            .update(heldSends)
            .set({ releaseAt: result.retryAt!.toISOString() })
            .where(eq(heldSends.id, heldId)),
        { db: deps.db }
      );
      await (deps.schedule ?? defaultSchedule)(ctx, heldId, result.retryAt);
      return { status: 'rescheduled' };
    }
    // Any other deny is final: consent withdrawn, an AI stop or pause, DNC, a switch turned off.
    await setStatus('cancelled', result.reason);
    return { status: 'cancelled', reason: result.reason };
  }
  return { status: 'skipped' };
}

/** Staff or owner cancels a held text from the Held list. */
export async function cancelHeldSend(ctx: TenantContextInput, heldId: string, db?: Db) {
  await withTenant(
    ctx,
    (tx) =>
      tx
        .update(heldSends)
        .set({ status: 'cancelled', reason: 'cancelled_by_user' })
        .where(and(eq(heldSends.id, heldId), eq(heldSends.status, 'held'))),
    { db }
  );
}
