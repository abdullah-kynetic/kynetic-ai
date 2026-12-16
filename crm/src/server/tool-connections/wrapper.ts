import { sql } from 'drizzle-orm';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  clientAllowedTools,
  clientToolConnections,
  toolCallUsage
} from '../db/schema/tool-connections';
import { AppError } from '../errors';
import { withTenant, type TenantContextInput } from '../tenancy';
import { ProviderError, type ToolProvider } from './provider';
import { redact } from './redact';
import { classOf, composioUserIdFor } from './service';

export const DEFAULT_DAILY_CALL_CAP = 500;

export type ToolStep = {
  tenantId: string;
  toolkit: string | null;
  toolSlug: string;
  status: 'ok' | 'refused' | 'unavailable' | 'failed' | 'capped';
  reason?: string;
  durationMs: number;
  input: unknown;
  output?: unknown;
};

/** Where steps go. O-1 (run recorder) plugs in here; the default drops them. */
export type StepRecorder = (step: ToolStep) => void | Promise<void>;

export type CallToolDeps = {
  provider: ToolProvider;
  db?: Db;
  recordStep?: StepRecorder;
  dailyCap?: number;
  /** Injectable clock so the cap day can be frozen in tests. */
  now?: () => Date;
};

export type CallToolResult = { ok: true; output: unknown } | { ok: false; reason: 'unavailable' };

/**
 * The single path from the AI to a client tool. Re-checks everything server side on every call
 * (SPEC-COMP rules 1, 2, 4, 8, 9): enabled on this client's list, class still not `send`, an active
 * connection that belongs to this tenant, and under the daily cap. A provider outage returns
 * `unavailable`; nothing here can send a message.
 */
export async function callTool(
  ctx: TenantContextInput,
  req: { toolSlug: string; input?: Record<string, unknown> },
  deps: CallToolDeps
): Promise<CallToolResult> {
  const started = Date.now();
  const record = deps.recordStep ?? (() => undefined);
  const input = req.input ?? {};
  const step = (s: Pick<ToolStep, 'status' | 'toolkit'> & Partial<ToolStep>) =>
    record({
      tenantId: ctx.tenantId,
      toolSlug: req.toolSlug,
      durationMs: Date.now() - started,
      input: redact(input),
      ...s
    });

  const gate = await withTenant(
    ctx,
    async (tx) => {
      const [allowed] = await tx
        .select()
        .from(clientAllowedTools)
        .where(
          and(eq(clientAllowedTools.toolSlug, req.toolSlug), eq(clientAllowedTools.enabled, true))
        );
      if (!allowed) return { deny: 'not_enabled' as const, toolkit: null };
      const cls = await classOf(tx, req.toolSlug);
      if (cls === 'send') return { deny: 'send_class' as const, toolkit: allowed.toolkit };
      const [conn] = await tx
        .select()
        .from(clientToolConnections)
        .where(
          and(
            eq(clientToolConnections.toolkit, allowed.toolkit),
            eq(clientToolConnections.status, 'active')
          )
        );
      if (!conn) return { deny: 'not_connected' as const, toolkit: allowed.toolkit };
      if (conn.composioUserId !== composioUserIdFor(ctx.tenantId)) {
        return { deny: 'wrong_tenant' as const, toolkit: allowed.toolkit };
      }
      const day = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
      const [u] = await tx
        .insert(toolCallUsage)
        .values({ tenantId: ctx.tenantId, day, calls: 1 })
        .onConflictDoUpdate({
          target: [toolCallUsage.tenantId, toolCallUsage.day],
          set: { calls: sql`${toolCallUsage.calls} + 1` }
        })
        .returning({ calls: toolCallUsage.calls });
      if ((u?.calls ?? 0) > (deps.dailyCap ?? DEFAULT_DAILY_CALL_CAP)) {
        return { deny: 'daily_cap' as const, toolkit: allowed.toolkit };
      }
      return { deny: null, toolkit: allowed.toolkit, composioUserId: conn.composioUserId };
    },
    { db: deps.db }
  );

  if (gate.deny) {
    await step({
      status: gate.deny === 'daily_cap' ? 'capped' : 'refused',
      toolkit: gate.toolkit,
      reason: gate.deny
    });
    throw new AppError(gate.deny === 'daily_cap' ? 'RATE_LIMITED' : 'FORBIDDEN', {
      message: `Tool call refused: ${gate.deny}.`
    });
  }

  try {
    const session = await deps.provider.createSession({
      composioUserId: gate.composioUserId!,
      allowedTools: [req.toolSlug]
    });
    const output = await session.callTool(req.toolSlug, input);
    await step({ status: 'ok', toolkit: gate.toolkit, output: redact(output) });
    return { ok: true, output };
  } catch (e) {
    if (e instanceof ProviderError) {
      await step({ status: 'unavailable', toolkit: gate.toolkit, reason: e.kind });
      return { ok: false, reason: 'unavailable' };
    }
    await step({ status: 'failed', toolkit: gate.toolkit });
    throw e;
  }
}
