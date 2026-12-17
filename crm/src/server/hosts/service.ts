import { randomBytes } from 'node:crypto';
import { and, asc, count, eq, ne, sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { tenantHosts } from '../db/schema';
import { audit } from '../audit';
import { emitEvent } from '../events';
import { AppError, ValidationError } from '../errors';
import { enqueue } from '../jobs';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';
import { getEnv } from '../env';
import { normalizeHostname } from './validation';

// SPEC-2-10 and SPEC-7-05. Kynetic staff add a client's hostname (OQ-7-04 default: staff only); the
// hosts.verify job then checks DNS on its own (verify.ts). Staff can still mark DNS verified by hand
// after reading the TXT record. No Caddy or DNS change happens here.

/** SPEC-7-05 section 5 (OQ-7-05 default): at most 3 live hosts per tenant. */
export const HOST_LIMIT = 3;

export type TenantHost = typeof tenantHosts.$inferSelect;
export type ResolvedHost = {
  tenantId: string;
  isCanonical: boolean;
  canonicalHostname: string | null;
  redirectToCanonical: boolean;
  tenantSlug: string;
};

const POSITIVE_TTL_MS = 60_000;
const NEGATIVE_TTL_MS = 10_000;
const cache = new Map<string, { at: number; value: ResolvedHost | null }>();
export const clearHostCache = (hostname?: string) =>
  hostname ? cache.delete(hostname) : cache.clear();

function requireStaff(ctx: TenantContextInput) {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
}

export async function addHost(
  ctx: TenantContextInput,
  hostname: string,
  opts: {
    db?: Db;
    enqueueVerify?: (tx: Tx, ref: { tenantId: string; hostId: string }) => Promise<unknown>;
  } = {}
): Promise<TenantHost> {
  requireStaff(ctx);
  const h = normalizeHostname(hostname);
  if (!h.ok) throw new ValidationError({ hostname: [h.reason] });
  try {
    return await withTenant(
      ctx,
      async (tx) => {
        // A double click or a repeat returns the row this tenant already has for the name.
        const live = await tx
          .select()
          .from(tenantHosts)
          .where(ne(tenantHosts.status, 'removed'))
          .for('update');
        const same = live.find((r) => r.hostname === h.hostname);
        if (same) return same;
        if (live.length >= HOST_LIMIT) throw new AppError('CONFLICT', { message: 'limit' });
        const [row] = await tx
          .insert(tenantHosts)
          .values({
            tenantId: sql`app_tenant_id()` as unknown as string,
            hostname: h.hostname,
            verifyToken: randomBytes(32).toString('hex'),
            createdBy: ctx.userId ?? null
          })
          .returning();
        await audit(tx, {
          action: 'host.add',
          entity: 'tenant_host',
          entityId: row.id,
          after: { hostname: row.hostname }
        });
        await emitEvent(tx, {
          name: 'host.added',
          tenantId: ctx.tenantId,
          actor: { type: 'user', id: ctx.userId },
          payload: { hostId: row.id }
        });
        // SPEC-7-05 section 6: the first DNS check runs a minute after the add.
        const ref = { tenantId: ctx.tenantId, hostId: row.id };
        await (
          opts.enqueueVerify ??
          ((t, r) =>
            enqueue('hosts.verify', r, {
              tx: t,
              startAfter: 60,
              singletonKey: `verify:${r.hostId}`
            }))
        )(tx, ref);
        return row;
      },
      { db: opts.db }
    );
  } catch (e) {
    const c = e as { code?: string; cause?: { code?: string } };
    if (c.code === '23505' || c.cause?.code === '23505')
      throw new AppError('CONFLICT', { message: 'in_use', cause: e });
    throw e;
  }
}

/** The TXT record name and value a client must publish. */
export const verifyRecord = (h: Pick<TenantHost, 'hostname' | 'verifyToken'>) => ({
  type: 'TXT' as const,
  name: `_kynetic-verify.${h.hostname}`,
  value: h.verifyToken
});

/** Staff pass the TXT values they saw. Without a matching token the host stays pending (SPEC-2-10-A6). */
export async function markDnsVerified(
  ctx: TenantContextInput,
  hostId: string,
  observedTxt: readonly string[],
  opts: { db?: Db } = {}
): Promise<TenantHost> {
  requireStaff(ctx);
  parseInput(uuidSchema, hostId);
  return withTenant(
    ctx,
    async (tx) => {
      const [host] = await tx
        .select()
        .from(tenantHosts)
        .where(eq(tenantHosts.id, hostId))
        .for('update')
        .limit(1);
      if (!host || host.status === 'removed') throw new AppError('NOT_FOUND');
      if (!observedTxt.some((v) => v.trim() === host.verifyToken))
        throw new ValidationError({ txt: ['token_not_found'] });
      if (
        host.status !== 'pending_dns' &&
        host.status !== 'cert_failed' &&
        host.status !== 'dns_lost'
      )
        return host;
      const [row] = await tx
        .update(tenantHosts)
        .set({
          status: 'dns_verified',
          statusChangedAt: sql`now()`,
          verifiedAt: sql`now()`,
          lastErrorCode: null,
          updatedAt: sql`now()`
        })
        .where(eq(tenantHosts.id, hostId))
        .returning();
      await audit(tx, {
        action: 'host.verify',
        entity: 'tenant_host',
        entityId: hostId,
        after: { status: row.status }
      });
      await emitEvent(tx, {
        name: 'host.dns_verified',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { hostId }
      });
      clearHostCache(host.hostname);
      return row;
    },
    { db: opts.db }
  );
}

export async function removeHost(ctx: TenantContextInput, hostId: string, opts: { db?: Db } = {}) {
  requireStaff(ctx);
  parseInput(uuidSchema, hostId);
  return withTenant(
    ctx,
    async (tx) => {
      const [row] = await tx
        .update(tenantHosts)
        .set({
          status: 'removed',
          removedAt: sql`now()`,
          statusChangedAt: sql`now()`,
          isCanonical: false,
          redirectToCanonical: false,
          updatedAt: sql`now()`
        })
        .where(and(eq(tenantHosts.id, hostId), ne(tenantHosts.status, 'removed')))
        .returning();
      if (!row) throw new AppError('NOT_FOUND');
      await audit(tx, {
        action: 'host.remove',
        entity: 'tenant_host',
        entityId: hostId,
        before: { hostname: row.hostname }
      });
      await emitEvent(tx, {
        name: 'host.removed',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { hostId }
      });
      clearHostCache(row.hostname); // removal bypasses the cache at once
      return row;
    },
    { db: opts.db }
  );
}

export async function listHosts(ctx: TenantContextInput, opts: { db?: Db } = {}) {
  return withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(tenantHosts)
        .where(ne(tenantHosts.status, 'removed'))
        .orderBy(asc(tenantHosts.createdAt)),
    {
      db: opts.db
    }
  );
}

/** Request hostname to tenant, for public routes. Only an exact `active` host of a live tenant resolves. */
export async function resolveHost(
  hostname: string,
  opts: { db?: Db; now?: number } = {}
): Promise<ResolvedHost | null> {
  if (!getEnv().CUSTOM_DOMAINS_ENABLED) return null; // kill switch: every host is unknown (SPEC-7-05-A14)
  const h = normalizeHostname(hostname);
  if (!h.ok) return null;
  const now = opts.now ?? Date.now();
  const hit = cache.get(h.hostname);
  if (hit && now - hit.at < (hit.value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS)) return hit.value;
  const rows = await withSystem(
    (tx) => tx.execute(sql`select * from resolve_host(${h.hostname})`),
    { db: opts.db }
  );
  const r = (
    rows as unknown as {
      tenant_id: string;
      is_canonical: boolean;
      canonical_hostname: string | null;
      redirect_to_canonical: boolean;
      tenant_slug: string;
    }[]
  )[0];
  const value = r
    ? {
        tenantId: r.tenant_id,
        isCanonical: r.is_canonical,
        canonicalHostname: r.canonical_hostname,
        redirectToCanonical: r.redirect_to_canonical,
        tenantSlug: r.tenant_slug
      }
    : null;
  cache.set(h.hostname, { at: now, value });
  return value;
}

/** The Caddy ask answer: may a certificate be requested for this name? Never cached. */
export async function hostAllowed(hostname: string, opts: { db?: Db } = {}): Promise<boolean> {
  const h = normalizeHostname(hostname);
  if (!h.ok) return false;
  const rows = await withSystem((tx) => tx.execute(sql`select host_allowed(${h.hostname}) as ok`), {
    db: opts.db
  });
  return (rows as unknown as { ok: boolean }[])[0]?.ok === true;
}

async function lockHost(tx: Tx, hostId: string): Promise<TenantHost> {
  const [host] = await tx
    .select()
    .from(tenantHosts)
    .where(eq(tenantHosts.id, hostId))
    .for('update')
    .limit(1);
  if (!host || host.status === 'removed') throw new AppError('NOT_FOUND');
  return host;
}

/**
 * SPEC-7-05 section 5. Makes one live host the canonical one (on) or none (off). The partial unique
 * index allows one canonical host per tenant, so the old one is cleared first. Safe to repeat.
 */
export async function setCanonical(
  ctx: TenantContextInput,
  hostId: string,
  on: boolean,
  opts: { db?: Db } = {}
): Promise<TenantHost> {
  requireStaff(ctx);
  parseInput(uuidSchema, hostId);
  return withTenant(
    ctx,
    async (tx) => {
      const host = await lockHost(tx, hostId);
      if (host.status !== 'active') throw new AppError('CONFLICT', { message: 'not_active' });
      if (host.isCanonical === on) return host;
      if (on)
        await tx
          .update(tenantHosts)
          .set({ isCanonical: false, updatedAt: sql`now()` })
          .where(and(eq(tenantHosts.isCanonical, true), ne(tenantHosts.status, 'removed')));
      const [row] = await tx
        .update(tenantHosts)
        .set({ isCanonical: on, redirectToCanonical: false, updatedAt: sql`now()` })
        .where(eq(tenantHosts.id, hostId))
        .returning();
      await audit(tx, {
        action: 'host.set_canonical',
        entity: 'tenant_host',
        entityId: hostId,
        after: { isCanonical: on }
      });
      clearHostCache();
      return row!;
    },
    { db: opts.db }
  );
}

/** SPEC-7-05 section 5. A live, non-canonical host answers 308 to the canonical host when on. */
export async function setRedirect(
  ctx: TenantContextInput,
  hostId: string,
  on: boolean,
  opts: { db?: Db } = {}
): Promise<TenantHost> {
  requireStaff(ctx);
  parseInput(uuidSchema, hostId);
  return withTenant(
    ctx,
    async (tx) => {
      const host = await lockHost(tx, hostId);
      if (host.status !== 'active') throw new AppError('CONFLICT', { message: 'not_active' });
      if (on && host.isCanonical) throw new AppError('CONFLICT', { message: 'is_canonical' });
      if (on) {
        const [c] = await tx
          .select({ n: count() })
          .from(tenantHosts)
          .where(and(eq(tenantHosts.isCanonical, true), eq(tenantHosts.status, 'active')));
        if (!c?.n) throw new AppError('CONFLICT', { message: 'no_canonical' });
      }
      if (host.redirectToCanonical === on) return host;
      const [row] = await tx
        .update(tenantHosts)
        .set({ redirectToCanonical: on, updatedAt: sql`now()` })
        .where(eq(tenantHosts.id, hostId))
        .returning();
      await audit(tx, {
        action: 'host.set_redirect',
        entity: 'tenant_host',
        entityId: hostId,
        after: { redirectToCanonical: on }
      });
      clearHostCache(host.hostname);
      return row!;
    },
    { db: opts.db }
  );
}

/** One host of the caller's tenant, or NOT_FOUND. */
export async function getHost(
  ctx: TenantContextInput,
  hostId: string,
  opts: { db?: Db } = {}
): Promise<TenantHost> {
  parseInput(uuidSchema, hostId);
  const [row] = await withTenant(
    ctx,
    (tx) => tx.select().from(tenantHosts).where(eq(tenantHosts.id, hostId)).limit(1),
    { db: opts.db }
  );
  if (!row || row.status === 'removed') throw new AppError('NOT_FOUND');
  return row;
}
