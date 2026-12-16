import { randomBytes } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { tenantHosts } from '../db/schema';
import { audit } from '../audit';
import { emitEvent } from '../events';
import { AppError, ValidationError } from '../errors';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';
import { normalizeHostname } from './validation';

// SPEC-2-10. Phase 2: Kynetic staff add hosts and mark DNS verified by hand after checking the TXT
// record. No DNS lookup, no job and no Caddy change happens here (SPEC-7-05 owns those).

export type TenantHost = typeof tenantHosts.$inferSelect;
export type ResolvedHost = {
  tenantId: string;
  isCanonical: boolean;
  canonicalHostname: string | null;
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
  opts: { db?: Db } = {}
): Promise<TenantHost> {
  requireStaff(ctx);
  const h = normalizeHostname(hostname);
  if (!h.ok) throw new ValidationError({ hostname: [h.reason] });
  try {
    return await withTenant(
      ctx,
      async (tx) => {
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
          isCanonical: false,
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
    (tx) => tx.select().from(tenantHosts).where(ne(tenantHosts.status, 'removed')),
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
  const h = normalizeHostname(hostname);
  if (!h.ok) return null;
  const now = opts.now ?? Date.now();
  const hit = cache.get(h.hostname);
  if (hit && now - hit.at < (hit.value ? POSITIVE_TTL_MS : NEGATIVE_TTL_MS)) return hit.value;
  const rows = await withSystem(
    (tx) =>
      tx.execute<{ tenant_id: string; is_canonical: boolean; canonical_hostname: string | null }>(
        sql`select * from resolve_host(${h.hostname})`
      ),
    { db: opts.db }
  );
  const r = (
    rows as unknown as {
      tenant_id: string;
      is_canonical: boolean;
      canonical_hostname: string | null;
    }[]
  )[0];
  const value = r
    ? {
        tenantId: r.tenant_id,
        isCanonical: r.is_canonical,
        canonicalHostname: r.canonical_hostname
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
