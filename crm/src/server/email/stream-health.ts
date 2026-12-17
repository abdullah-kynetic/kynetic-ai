import { and, eq, gte, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { emailStreamState, emailStreamStats } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { withTenant, type TenantContextInput } from '../tenancy';
import { evaluateCounts, nextState, WINDOW_DAYS, type StreamState } from './deliverability';
import type { EmailStream } from './suppression-rules';

// SPEC-6-06: per-tenant stream counts, the autopause check and the staff resume.

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export type StreamDelta = Partial<{
  sent: number;
  delivered: number;
  hardBounced: number;
  softBounced: number;
  complained: number;
}>;

export async function recordStreamCounts(
  ctx: TenantContextInput,
  stream: EmailStream,
  delta: StreamDelta,
  opts: { db?: Db; now?: Date } = {}
): Promise<void> {
  const day = dayOf(opts.now ?? new Date());
  const d = { sent: 0, delivered: 0, hardBounced: 0, softBounced: 0, complained: 0, ...delta };
  await withTenant(
    ctx,
    (tx) =>
      tx
        .insert(emailStreamStats)
        .values({ tenantId: ctx.tenantId, stream, day, ...d })
        .onConflictDoUpdate({
          target: [emailStreamStats.tenantId, emailStreamStats.stream, emailStreamStats.day],
          set: {
            sent: sql`${emailStreamStats.sent} + ${d.sent}`,
            delivered: sql`${emailStreamStats.delivered} + ${d.delivered}`,
            hardBounced: sql`${emailStreamStats.hardBounced} + ${d.hardBounced}`,
            softBounced: sql`${emailStreamStats.softBounced} + ${d.softBounced}`,
            complained: sql`${emailStreamStats.complained} + ${d.complained}`
          }
        }),
    { db: opts.db }
  );
}

/**
 * Evaluates the rolling window and moves the state up when needed. Running it twice changes nothing
 * and emits one event (SPEC-6-06-A7). With autopause off it warns and never pauses (A5).
 */
export async function evaluateStream(
  ctx: TenantContextInput,
  stream: EmailStream,
  opts: { db?: Db; now?: Date; autopause?: boolean } = {}
): Promise<{ state: StreamState; changed: boolean; reason: string | null }> {
  const now = opts.now ?? new Date();
  const autopause = opts.autopause ?? getEnv().EMAIL_DELIVERABILITY_AUTOPAUSE === 'on';
  const since = dayOf(new Date(now.getTime() - (WINDOW_DAYS - 1) * 86_400_000));
  return withTenant(
    ctx,
    async (tx) => {
      const [sum] = await tx
        .select({
          sent: sql<number>`coalesce(sum(${emailStreamStats.sent}), 0)::int`,
          hardBounced: sql<number>`coalesce(sum(${emailStreamStats.hardBounced}), 0)::int`,
          complained: sql<number>`coalesce(sum(${emailStreamStats.complained}), 0)::int`
        })
        .from(emailStreamStats)
        .where(and(eq(emailStreamStats.stream, stream), gte(emailStreamStats.day, since)));
      const ev = evaluateCounts(sum, { autopause });
      const [cur] = await tx
        .select({ state: emailStreamState.state })
        .from(emailStreamState)
        .where(eq(emailStreamState.stream, stream))
        .limit(1);
      const current = (cur?.state ?? 'ok') as StreamState;
      const next = nextState(current, ev.state);
      if (next === current) return { state: current, changed: false, reason: null };
      await tx
        .insert(emailStreamState)
        .values({
          tenantId: ctx.tenantId,
          stream,
          state: next,
          reason: ev.reason,
          since: now.toISOString()
        })
        .onConflictDoUpdate({
          target: [emailStreamState.tenantId, emailStreamState.stream],
          set: { state: next, reason: ev.reason, since: now.toISOString() }
        });
      await emitEvent(tx, {
        name: next === 'paused' ? 'email.stream_paused' : 'email.stream_warning',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: {
          stream,
          reason: ev.reason,
          hardRate: ev.hardRate,
          complaintRate: ev.complaintRate,
          windowDays: WINDOW_DAYS
        }
      });
      return { state: next, changed: true, reason: ev.reason };
    },
    { db: opts.db }
  );
}

/** Staff (platform admin) only, and only with a note. A client user can never resume (SPEC-6-06-A4). */
export async function resumeStream(
  ctx: TenantContextInput & { userId?: string },
  stream: EmailStream,
  note: string,
  opts: { db?: Db; now?: Date } = {}
): Promise<void> {
  if (ctx.role !== 'admin') throw new Error('FORBIDDEN: only Kynetic staff can resume a stream');
  if (!note.trim()) throw new Error('VALIDATION_FAILED: a note is required to resume');
  const now = (opts.now ?? new Date()).toISOString();
  await withTenant(
    ctx,
    async (tx) => {
      await tx
        .update(emailStreamState)
        .set({
          state: 'ok',
          reason: null,
          since: now,
          resumedBy: ctx.userId ?? null,
          resumedAt: now,
          note: note.trim()
        })
        .where(eq(emailStreamState.stream, stream));
      await emitEvent(tx, {
        name: 'email.stream_resumed',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { stream }
      });
    },
    { db: opts.db }
  );
}

/** The gate-side check: a paused marketing stream denies `email_paused`; system email is not stopped. */
export async function checkStreamAllowed(
  ctx: TenantContextInput,
  stream: EmailStream,
  opts: { db?: Db } = {}
): Promise<{ ok: true } | { ok: false; reason: 'email_paused' }> {
  if (stream !== 'marketing') return { ok: true };
  const [row] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select({ state: emailStreamState.state })
        .from(emailStreamState)
        .where(eq(emailStreamState.stream, stream))
        .limit(1),
    { db: opts.db }
  );
  return row?.state === 'paused' ? { ok: false, reason: 'email_paused' } : { ok: true };
}
