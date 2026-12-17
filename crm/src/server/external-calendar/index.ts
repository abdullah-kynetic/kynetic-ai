import { and, eq, gt, lt, notInArray, sql } from 'drizzle-orm';
import { ProviderError } from '../adapters/errors';
import { getWorkerDb, type Db, type Tx } from '../db/client';
import { externalBusyBlocks, externalCalendarConnections, resources } from '../db/schema';
import { getEnv, type Env } from '../env';
import { emitEvent } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { notify } from '../notifications';
import { listScheduledTenants } from '../schedules';
import { readTenantSecret, writeTenantSecret } from '../secrets';
import { withTenant } from '../tenancy';
import type { ExternalCalendarProvider } from './types';

export type { BusyEvent, ExternalCalendarProvider } from './types';
export { FakeExternalCalendarProvider } from './fake';
export { busyBlocksForResource } from './busy';

// SPEC-2-05, busy-time half (Google to portal only). A connected staff calendar's busy time is copied
// into `external_busy_blocks` and read by the availability engine as extra blocked time for the
// connection's resource. It never becomes an appointment, and nothing is written to Google.
// Nothing runs in stub mode or while GOOGLE_CALENDAR_SYNC_ENABLED is off. The Google adapter itself
// waits for the OAuth app (OQ-3), so even with the flag on no provider exists until it is built.

export const CALENDAR_SECRET_PROVIDER = 'google_calendar';
export const CALENDAR_PULL_CRON = '*/5 * * * *';
/** How far ahead busy time is read. Matches the longest booking horizon a service may set. */
export const PULL_HORIZON_DAYS = 365;
const DAY_MS = 86_400_000;

export const connectionSecretName = (connectionId: string) => `conn:${connectionId}`;

/**
 * The calendar provider this process may call, or null. Stub mode always gives null, so a fake or
 * test calendar can never be read into real availability, and so does the flag being off.
 */
export function resolveExternalCalendarProvider(
  env: Pick<Env, 'PROVIDER_MODE' | 'GOOGLE_CALENDAR_SYNC_ENABLED'> = getEnv(),
  make: () => ExternalCalendarProvider | null = () => null
): ExternalCalendarProvider | null {
  if (env.PROVIDER_MODE === 'stub') return null;
  if (!env.GOOGLE_CALENDAR_SYNC_ENABLED) return null;
  return make();
}

type ConnectInput = {
  userId: string | null;
  resourceId: string;
  calendarId: string;
  accountEmail: string | null;
  /** The OAuth token. Stored encrypted in tenant_secrets, never in the connection row. */
  token: string;
};

/**
 * Stores a staff calendar connection and its token. The OAuth callback (not built until OQ-3) is the
 * only intended caller. Needs a worker-role connection because tenant_secrets is closed to the app.
 */
export async function saveCalendarConnection(
  tenantId: string,
  input: ConnectInput,
  opts: { db?: Db } = {}
): Promise<{ id: string }> {
  const db = opts.db ?? getWorkerDb();
  return withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [row] = await tx
        .insert(externalCalendarConnections)
        .values({
          tenantId,
          userId: input.userId,
          resourceId: input.resourceId,
          provider: 'google',
          calendarId: input.calendarId,
          accountEmail: input.accountEmail,
          status: 'active'
        })
        .returning({ id: externalCalendarConnections.id });
      await writeTenantSecret(
        tx,
        { tenantId, provider: CALENDAR_SECRET_PROVIDER, name: connectionSecretName(row!.id) },
        input.token
      );
      return { id: row!.id };
    },
    { db }
  );
}

export type PullResult =
  | { status: 'synced'; blocks: number; changed: boolean }
  | { status: 'skipped'; reason: 'no_provider' | 'not_active' | 'not_found' }
  | { status: 'needs_reauth' }
  | { status: 'error'; code: string };

type PullDeps = { provider: ExternalCalendarProvider | null; db?: Db; now?: Date };

/** Short, token-free text for `last_error` and logs. Provider messages are never copied. */
function safeError(e: ProviderError): string {
  return `${e.kind}:${e.code}`.replace(/[^a-z0-9:_-]/gi, '').slice(0, 60);
}

/**
 * Copies one connection's busy time into `external_busy_blocks`. Idempotent by
 * (connection, external event id). A revoked sign-in (401) sets `needs_reauth`, tells staff once and
 * does not throw, so the job does not retry it; later sweeps skip the connection until a reconnect.
 * A transient provider error is rethrown so the job's own retry policy applies.
 */
export async function pullConnection(
  tenantId: string,
  connectionId: string,
  deps: PullDeps
): Promise<PullResult> {
  if (!deps.provider) return { status: 'skipped', reason: 'no_provider' };
  const provider = deps.provider;
  const db = deps.db ?? getWorkerDb();
  const ctx = { tenantId, role: 'system' as const };
  const now = deps.now ?? new Date();

  const loaded = await withTenant(
    ctx,
    async (tx) => {
      const [conn] = await tx
        .select()
        .from(externalCalendarConnections)
        .where(eq(externalCalendarConnections.id, connectionId))
        .limit(1);
      if (!conn) return null;
      const token =
        conn.status === 'active'
          ? await readTenantSecret(tx, {
              tenantId,
              provider: CALENDAR_SECRET_PROVIDER,
              name: connectionSecretName(conn.id)
            })
          : null;
      return { conn, token };
    },
    { db }
  );
  if (!loaded) return { status: 'skipped', reason: 'not_found' };
  const { conn, token } = loaded;
  if (conn.status !== 'active') return { status: 'skipped', reason: 'not_active' };

  const from = new Date(now.getTime() - DAY_MS);
  const to = new Date(now.getTime() + PULL_HORIZON_DAYS * DAY_MS);

  const fail = (status: 'needs_reauth' | 'error', lastError: string, title: string, body: string) =>
    withTenant(
      ctx,
      async (tx) => {
        const moved = await tx
          .update(externalCalendarConnections)
          .set({ status, lastError, updatedAt: sql`now()` })
          .where(
            and(
              eq(externalCalendarConnections.id, conn.id),
              eq(externalCalendarConnections.status, 'active')
            )
          )
          .returning({ id: externalCalendarConnections.id });
        // Only the change from active tells staff, so a repeated failure never repeats the notice.
        if (moved.length)
          await notify(tx, {
            type: 'action_needed',
            userId: conn.userId ?? null,
            title,
            body,
            link: '/dashboard/settings'
          });
      },
      { db }
    );

  if (!token) {
    await fail(
      'needs_reauth',
      'missing_token',
      'Sign in to Google again to keep syncing',
      'Your calendar connection has no saved sign-in, so busy times no longer block bookings.'
    );
    return { status: 'needs_reauth' };
  }

  let events;
  try {
    events = await provider.listBusy({ calendarId: conn.calendarId, token, from, to });
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.code === 'unauthorized') {
      await fail(
        'needs_reauth',
        safeError(e),
        'Sign in to Google again to keep syncing',
        'Google stopped accepting the calendar sign-in, so busy times no longer block bookings.'
      );
      return { status: 'needs_reauth' };
    }
    if (e.kind === 'transient') throw e;
    await fail(
      'error',
      safeError(e),
      'Google Calendar stopped syncing',
      'Busy times from Google no longer block bookings until the connection is fixed.'
    );
    return { status: 'error', code: safeError(e) };
  }

  // Busy time only: opaque, not cancelled, and only the times are kept.
  const busy = events.filter(
    (e) => e.transparency === 'opaque' && !e.cancelled && e.endsAt > e.startsAt
  );
  const keep = [...new Map(busy.map((e) => [e.externalEventId, e])).values()];

  return withTenant(
    ctx,
    async (tx) => {
      const window = and(
        eq(externalBusyBlocks.connectionId, conn.id),
        lt(externalBusyBlocks.startsAt, to.toISOString()),
        gt(externalBusyBlocks.endsAt, from.toISOString())
      );
      const before = await tx
        .select({
          id: externalBusyBlocks.externalEventId,
          s: externalBusyBlocks.startsAt,
          e: externalBusyBlocks.endsAt
        })
        .from(externalBusyBlocks)
        .where(window);
      const removed = await tx
        .delete(externalBusyBlocks)
        .where(
          keep.length
            ? and(
                window,
                notInArray(
                  externalBusyBlocks.externalEventId,
                  keep.map((k) => k.externalEventId)
                )
              )
            : window
        )
        .returning({ id: externalBusyBlocks.id });
      for (const k of keep)
        await tx
          .insert(externalBusyBlocks)
          .values({
            tenantId,
            connectionId: conn.id,
            externalEventId: k.externalEventId,
            startsAt: k.startsAt.toISOString(),
            endsAt: k.endsAt.toISOString(),
            transparency: 'opaque'
          })
          .onConflictDoUpdate({
            target: [externalBusyBlocks.connectionId, externalBusyBlocks.externalEventId],
            set: {
              startsAt: k.startsAt.toISOString(),
              endsAt: k.endsAt.toISOString(),
              updatedAt: sql`now()`
            }
          });
      const prev = new Map(before.map((b) => [b.id, b]));
      const changed =
        removed.length > 0 ||
        keep.some((k) => {
          const p = prev.get(k.externalEventId);
          return (
            !p ||
            new Date(p.s).getTime() !== k.startsAt.getTime() ||
            new Date(p.e).getTime() !== k.endsAt.getTime()
          );
        });
      await tx
        .update(externalCalendarConnections)
        .set({ lastSyncedAt: now.toISOString(), lastError: null, updatedAt: sql`now()` })
        .where(eq(externalCalendarConnections.id, conn.id));
      if (changed)
        await emitEvent(tx, {
          name: 'availability.updated',
          tenantId,
          actor: { type: 'system' },
          payload: { id: conn.resourceId }
        });
      return { status: 'synced' as const, blocks: keep.length, changed };
    },
    { db }
  );
}

/** One sweep: every active connection of every operating tenant. A failing connection never stops the rest. */
export async function runCalendarPullSweep(
  deps: PullDeps & { tenantIds?: string[] }
): Promise<{ pulled: number; failed: number }> {
  const out = { pulled: 0, failed: 0 };
  if (!deps.provider) return out;
  const db = deps.db ?? getWorkerDb();
  const tenantIds = deps.tenantIds ?? (await listScheduledTenants({ db })).map((t) => t.tenantId);
  for (const tenantId of tenantIds) {
    const ids = await withTenant(
      { tenantId, role: 'system' },
      (tx) =>
        tx
          .select({ id: externalCalendarConnections.id })
          .from(externalCalendarConnections)
          .where(eq(externalCalendarConnections.status, 'active')),
      { db }
    );
    for (const { id } of ids) {
      try {
        await pullConnection(tenantId, id, { ...deps, db });
        out.pulled++;
      } catch (e) {
        // Transient: the next sweep in five minutes is the retry. Only the error kind is logged.
        out.failed++;
        console.warn('calendar.pull failed', {
          tenantId,
          connectionId: id,
          error: e instanceof ProviderError ? safeError(e) : 'unexpected'
        });
      }
    }
  }
  return out;
}

/** Connection status for screens and health checks. Never includes tokens. */
export async function listCalendarConnections(tx: Tx) {
  return tx
    .select({
      id: externalCalendarConnections.id,
      userId: externalCalendarConnections.userId,
      resourceId: externalCalendarConnections.resourceId,
      resourceName: resources.name,
      provider: externalCalendarConnections.provider,
      accountEmail: externalCalendarConnections.accountEmail,
      status: externalCalendarConnections.status,
      lastSyncedAt: externalCalendarConnections.lastSyncedAt,
      lastError: externalCalendarConnections.lastError
    })
    .from(externalCalendarConnections)
    .innerJoin(resources, eq(resources.id, externalCalendarConnections.resourceId));
}

export async function registerCalendarPullWorker(): Promise<void> {
  await registerWorker('calendar.pull', async () => {
    await runCalendarPullSweep({ provider: resolveExternalCalendarProvider() });
  });
}

export async function scheduleCalendarPull(): Promise<void> {
  await scheduleRecurring('worker', 'calendar.pull', CALENDAR_PULL_CRON, {}, 'calendar-pull');
}
