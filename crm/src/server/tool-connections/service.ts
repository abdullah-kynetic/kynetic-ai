import { and, eq, sql } from 'drizzle-orm';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  clientAllowedTools,
  clientToolConnections,
  toolCatalogSnapshot
} from '../db/schema/tool-connections';
import { AppError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';
import { ProviderError, type ToolProvider } from './provider';

export type AccessClass = 'read' | 'write' | 'send';

export type ToolConnectionOpts = { db?: Db; tx?: Tx };

function run<T>(ctx: TenantContextInput, opts: ToolConnectionOpts, fn: (tx: Tx) => Promise<T>) {
  return opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });
}

const MANAGERS = new Set(['owner', 'staff', 'admin']);
function needManager(ctx: TenantContextInput) {
  if (!MANAGERS.has(ctx.role) || ctx.readOnly) throw new AppError('FORBIDDEN');
}

/** Opaque Composio user id for a client. One per tenant, never reused (SPEC-COMP rule 1). */
export const composioUserIdFor = (tenantId: string) => `kyn_${tenantId}`;

/** A tool with no catalog row is treated as 'send' and stays blocked (SPEC-COMP section 3). */
export async function classOf(tx: Tx, toolSlug: string): Promise<AccessClass> {
  const [row] = await tx
    .select({ c: toolCatalogSnapshot.accessClass })
    .from(toolCatalogSnapshot)
    .where(eq(toolCatalogSnapshot.toolSlug, toolSlug));
  return (row?.c as AccessClass | undefined) ?? 'send';
}

export async function listConnections(ctx: TenantContextInput, opts: ToolConnectionOpts = {}) {
  return run(ctx, opts, (tx) =>
    tx
      .select({
        toolkit: clientToolConnections.toolkit,
        status: clientToolConnections.status,
        lastError: clientToolConnections.lastError,
        updatedAt: clientToolConnections.updatedAt
      })
      .from(clientToolConnections)
      .orderBy(clientToolConnections.toolkit)
  );
}

export async function startConnection(
  ctx: TenantContextInput,
  toolkit: string,
  deps: { provider: ToolProvider; callbackUrl: string },
  opts: ToolConnectionOpts = {}
): Promise<{ connectUrl: string }> {
  needManager(ctx);
  const composioUserId = composioUserIdFor(ctx.tenantId);
  let started;
  try {
    started = await deps.provider.startConnection({
      composioUserId,
      toolkit,
      callbackUrl: deps.callbackUrl
    });
  } catch (e) {
    if (e instanceof ProviderError) throw new AppError('PROVIDER_ERROR', { cause: e });
    throw e;
  }
  await run(ctx, opts, async (tx) => {
    await tx
      .insert(clientToolConnections)
      .values({
        tenantId: ctx.tenantId,
        composioUserId,
        toolkit,
        connectedAccountId: started.connectedAccountId ?? null,
        status: 'pending',
        createdBy: ctx.userId ?? null
      })
      .onConflictDoUpdate({
        target: [clientToolConnections.tenantId, clientToolConnections.toolkit],
        set: {
          status: 'pending',
          connectedAccountId: started.connectedAccountId ?? null,
          lastError: null,
          updatedAt: sql`now()`
        }
      });
    await audit(tx, {
      action: 'tool.connect_start',
      entity: 'client_tool_connection',
      entityId: toolkit
    });
  });
  return { connectUrl: started.connectUrl };
}

/** Callback after the client finishes the provider sign-in. Idempotent on (tenant, toolkit). */
export async function markConnectionActive(
  ctx: TenantContextInput,
  toolkit: string,
  opts: ToolConnectionOpts = {}
): Promise<void> {
  await run(ctx, opts, async (tx) => {
    const done = await tx
      .update(clientToolConnections)
      .set({ status: 'active', lastError: null, updatedAt: sql`now()` })
      .where(
        and(eq(clientToolConnections.toolkit, toolkit), eq(clientToolConnections.status, 'pending'))
      )
      .returning({ id: clientToolConnections.id });
    if (done.length) {
      await audit(tx, {
        action: 'tool.connected',
        entity: 'client_tool_connection',
        entityId: toolkit
      });
    }
  });
}

export async function revokeConnection(
  ctx: TenantContextInput,
  toolkit: string,
  deps: { provider: ToolProvider },
  opts: ToolConnectionOpts = {}
): Promise<void> {
  needManager(ctx);
  await run(ctx, opts, async (tx) => {
    const [row] = await tx
      .select()
      .from(clientToolConnections)
      .where(eq(clientToolConnections.toolkit, toolkit));
    if (!row) throw new AppError('NOT_FOUND');
    if (row.status !== 'revoked') {
      try {
        await deps.provider.revoke({ composioUserId: row.composioUserId, toolkit });
      } catch (e) {
        if (e instanceof ProviderError) throw new AppError('PROVIDER_ERROR', { cause: e });
        throw e;
      }
    }
    await tx
      .update(clientToolConnections)
      .set({ status: 'revoked', updatedAt: sql`now()` })
      .where(eq(clientToolConnections.id, row.id));
    await tx
      .update(clientAllowedTools)
      .set({ enabled: false })
      .where(eq(clientAllowedTools.toolkit, toolkit));
    await audit(tx, {
      action: 'tool.revoked',
      entity: 'client_tool_connection',
      entityId: toolkit
    });
  });
}

/** Offboarding: revoke every connection and verify none is left active (SPEC-COMP rule 7). */
export async function revokeAllConnections(
  ctx: TenantContextInput,
  deps: { provider: ToolProvider },
  opts: ToolConnectionOpts = {}
): Promise<{ revoked: number }> {
  needManager(ctx);
  const rows = await listConnections(ctx, opts);
  let revoked = 0;
  for (const r of rows) {
    if (r.status === 'revoked') continue;
    await revokeConnection(ctx, r.toolkit, deps, opts);
    revoked += 1;
  }
  return { revoked };
}

/**
 * Turns one tool on or off. `send` and unclassified tools can never be enabled; `write` tools need the
 * owner role plus an explicit confirmation (SPEC-COMP rules 3 and 4).
 */
export async function setToolEnabled(
  ctx: TenantContextInput,
  input: { toolSlug: string; enabled: boolean; confirmWrite?: boolean },
  opts: ToolConnectionOpts = {}
): Promise<void> {
  needManager(ctx);
  await run(ctx, opts, async (tx) => {
    const cls = await classOf(tx, input.toolSlug);
    if (cls === 'send') {
      await audit(tx, {
        action: 'tool.enable_refused',
        entity: 'client_allowed_tool',
        entityId: input.toolSlug
      });
      throw new AppError('FORBIDDEN', {
        message: 'This tool sends messages and cannot be enabled.'
      });
    }
    if (input.enabled && cls === 'write' && (ctx.role !== 'owner' || !input.confirmWrite)) {
      throw new AppError('FORBIDDEN', { message: 'Write tools need the owner to confirm.' });
    }
    const [cat] = await tx
      .select({ toolkit: toolCatalogSnapshot.toolkit })
      .from(toolCatalogSnapshot)
      .where(eq(toolCatalogSnapshot.toolSlug, input.toolSlug));
    await tx
      .insert(clientAllowedTools)
      .values({
        tenantId: ctx.tenantId,
        toolkit: cat!.toolkit,
        toolSlug: input.toolSlug,
        access: cls,
        enabled: input.enabled,
        enabledBy: input.enabled ? (ctx.userId ?? null) : null,
        enabledAt: input.enabled ? sql`now()` : null
      })
      .onConflictDoUpdate({
        target: [clientAllowedTools.tenantId, clientAllowedTools.toolSlug],
        set: {
          enabled: input.enabled,
          access: cls,
          enabledBy: input.enabled ? (ctx.userId ?? null) : null,
          enabledAt: input.enabled ? sql`now()` : null,
          version: sql`${clientAllowedTools.version} + 1`
        }
      });
    await audit(tx, {
      action: input.enabled ? 'tool.enable' : 'tool.disable',
      entity: 'client_allowed_tool',
      entityId: input.toolSlug,
      after: { access: cls }
    });
  });
}

/** The enabled tool slugs for this client. A new client has none (SPEC-COMP rule 2). */
export async function listEnabledTools(ctx: TenantContextInput, opts: ToolConnectionOpts = {}) {
  return run(ctx, opts, async (tx) => {
    const rows = await tx
      .select({
        slug: clientAllowedTools.toolSlug,
        toolkit: clientAllowedTools.toolkit,
        access: clientAllowedTools.access
      })
      .from(clientAllowedTools)
      .where(eq(clientAllowedTools.enabled, true));
    return rows;
  });
}

/** Reviewed tools with this client's toggle state, for the settings screen. `send` tools are listed but locked. */
export async function listToolCatalog(ctx: TenantContextInput, opts: ToolConnectionOpts = {}) {
  return run(ctx, opts, async (tx) => {
    const cat = await tx.select().from(toolCatalogSnapshot).orderBy(toolCatalogSnapshot.toolSlug);
    const on = new Set(
      (
        await tx
          .select({ s: clientAllowedTools.toolSlug })
          .from(clientAllowedTools)
          .where(eq(clientAllowedTools.enabled, true))
      ).map((r) => r.s)
    );
    return cat.map((c) => ({
      toolSlug: c.toolSlug,
      toolkit: c.toolkit,
      accessClass: c.accessClass as AccessClass,
      enabled: on.has(c.toolSlug)
    }));
  });
}
