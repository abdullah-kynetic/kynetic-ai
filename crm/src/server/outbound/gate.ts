import { and, count, eq, gte, isNull, sql } from 'drizzle-orm';
import { STATE_RULES } from '../compliance';
import { canContact } from '../consent';
import type { Tx } from '../db/client';
import {
  activities,
  alexConfigs,
  calls,
  contacts,
  phoneNumbers,
  platformSettings,
  tenantModules,
  tenants
} from '../db/schema';
import { getEnv } from '../env';
import { autonomyDecision, loadTenantWindow } from './autonomy';
import { monthSmsSpendMicros, smsCapDecision } from '../messaging/cost';
import { withRun } from '../runs';
import { zonedMonthStart } from '../schedules/calendar';
import { withTenant, type TenantContextInput } from '../tenancy';
import {
  CONTACT_CALL_CAPS,
  type GateDecision,
  type OutboundGateOpts,
  type OutboundRequest
} from './types';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/**
 * The single guard every call and SMS passes through (CODE_STYLE, SECURITY 3.9). Feature code never
 * reaches a provider adapter without an allow from here, and a deny means no provider call.
 *
 * Checks run cheapest and most final first: env kill switch, portal-wide pause, tenant kill switch,
 * suspended tenant, spend cap (calls only), module off, Alex paused (calls and texts), SMS not
 * approved, rate caps, and last `canContact` (consent, DNC, quiet hours). The env flag is read on
 * each call and always wins. No code path here can turn that flag on. A portal pause only tightens.
 */
export async function checkOutbound(
  ctx: TenantContextInput,
  req: OutboundRequest,
  now: Date,
  opts: OutboundGateOpts = {}
): Promise<GateDecision> {
  const outboundEnabled = opts.outboundEnabled ?? getEnv().OUTBOUND_ENABLED;
  const body = async (tx: Tx): Promise<GateDecision> => {
    const early = await configDecision(tx, ctx, req, now, outboundEnabled, opts);
    if (early) {
      if (opts.audit !== false) await logBlocked(tx, ctx, req, now, early);
      return early;
    }
    if (opts.replyToInbound && req.channel === 'sms') return { allowed: true };
    return canContact(ctx, req.contactId, req.channel, now, {
      tx,
      purpose: req.purpose,
      audit: opts.audit,
      stateWindows: opts.stateWindows ?? STATE_RULES.quietWindows,
      tenantWindow: await loadTenantWindow(tx, ctx.tenantId),
      ruleVersion: STATE_RULES.version
    });
  };
  const decision = await (opts.tx ? body(opts.tx) : withTenant(ctx, body, { db: opts.db }));
  if (opts.audit !== false) await recordGateRun(ctx, req, opts, decision);
  return decision;
}

const deny = (reason: Extract<GateDecision, { allowed: false }>['reason']): GateDecision => ({
  allowed: false,
  reason
});

async function configDecision(
  tx: Tx,
  ctx: TenantContextInput,
  req: OutboundRequest,
  now: Date,
  outboundEnabled: boolean,
  opts: OutboundGateOpts
): Promise<GateDecision | null> {
  if (!outboundEnabled) return deny('outbound_disabled');

  const [settings] = await tx
    .select({ outboundPaused: platformSettings.outboundPaused })
    .from(platformSettings)
    .where(eq(platformSettings.singleton, true))
    .limit(1);
  if (settings?.outboundPaused) return deny('global_pause');

  const [tenant] = await tx
    .select({
      status: tenants.status,
      offboardedAt: tenants.offboardedAt,
      monthlySpendCapCents: tenants.monthlySpendCapCents,
      timezone: tenants.timezone
    })
    .from(tenants)
    .where(eq(tenants.id, ctx.tenantId))
    .limit(1);
  if (!tenant) return deny('tenant_suspended');

  const [platform] = await tx
    .select({ config: tenantModules.config })
    .from(tenantModules)
    .where(and(eq(tenantModules.tenantId, ctx.tenantId), eq(tenantModules.moduleKey, 'platform')))
    .limit(1);
  const kill =
    (platform?.config as { outbound_kill_switch?: unknown } | undefined)?.outbound_kill_switch ===
    true;
  if (kill && tenant.offboardedAt) return deny('tenant_kill');
  if (kill) return deny('outbound_disabled');
  if (tenant.status === 'suspended' || tenant.status === 'offboarded') {
    return deny('tenant_suspended');
  }

  // SPEC-1-11-A2: the cap is shared, so a call is refused once calls and texts together reach it.
  if (
    req.channel === 'phone_call' &&
    tenant.monthlySpendCapCents != null &&
    (await monthCallCostCents(tx, ctx.tenantId, now, tenant.timezone ?? 'UTC')) +
      Math.ceil((await monthSmsSpendMicros(tx, ctx.tenantId, now)) / 10_000) >=
      tenant.monthlySpendCapCents
  ) {
    await rememberSpendCap(tx, ctx.tenantId, now);
    return deny('spend_cap');
  }

  // SPEC-1-11-A1: texts count toward the shared monthly cap (and the optional SMS cap). The STOP or
  // HELP reply is exempt inside smsCapDecision, so a person can always opt out at the cap.
  if (req.channel === 'sms') {
    const cap = await smsCapDecision(tx, ctx.tenantId, now, {
      replyToInbound: opts.replyToInbound
    });
    if (!cap.allowed) return deny('spend_cap');
  }

  const [mod] = await tx
    .select({ enabled: tenantModules.enabled })
    .from(tenantModules)
    .where(and(eq(tenantModules.tenantId, ctx.tenantId), eq(tenantModules.moduleKey, req.module)))
    .limit(1);
  if (!mod?.enabled) return deny('module_off');

  if (req.channel === 'phone_call' || req.channel === 'sms') {
    const [alex] = await tx
      .select({ paused: alexConfigs.paused })
      .from(alexConfigs)
      .where(eq(alexConfigs.tenantId, ctx.tenantId))
      .limit(1);
    if (alex?.paused) return deny('alex_paused');
  }

  if (req.channel === 'sms') {
    const [approved] = await tx
      .select({ id: phoneNumbers.id })
      .from(phoneNumbers)
      .where(
        and(
          eq(phoneNumbers.tenantId, ctx.tenantId),
          eq(phoneNumbers.a2PStatus, 'approved'),
          isNull(phoneNumbers.releasedAt)
        )
      )
      .limit(1);
    if (!approved) return deny('sms_not_approved');
  }

  if (req.channel === 'phone_call' && (await overCallCap(tx, ctx.tenantId, req, now, opts))) {
    return deny('rate_cap');
  }
  // SPEC-1-AUTO: limits for the AI's own sends. Skipped for the one STOP or HELP reply (replyToInbound).
  if (!opts.replyToInbound) {
    return autonomyDecision(tx, ctx.tenantId, req, req.initiator ?? opts.initiator ?? 'user', now);
  }
  return null;
}

async function monthCallCostCents(
  tx: Tx,
  tenantId: string,
  now: Date,
  timeZone: string
): Promise<number> {
  const start = zonedMonthStart(now, timeZone).toISOString();
  const [row] = await tx
    .select({ cents: sql<number>`coalesce(sum(${calls.costCents}), 0)::int` })
    .from(calls)
    .where(and(eq(calls.tenantId, tenantId), gte(calls.startedAt, start)))
    .limit(1);
  return Number(row?.cents ?? 0);
}

/** One in-app notice and one audit row per tenant per month. A failure still blocks the call. */
async function rememberSpendCap(tx: Tx, tenantId: string, now: Date): Promise<void> {
  if (typeof tx.execute !== 'function') return;
  try {
    await tx.execute(
      sql`select note_spend_cap_reached(${tenantId}::uuid, ${now.toISOString()}::timestamptz)`
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'spend cap note failed',
        tenantId,
        error: error instanceof Error ? error.name : 'unknown'
      })
    );
  }
}

async function overCallCap(
  tx: Tx,
  tenantId: string,
  req: OutboundRequest,
  now: Date,
  opts: OutboundGateOpts
): Promise<boolean> {
  const since = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const outbound = (from: string, contactId?: string) =>
    tx
      .select({ n: count() })
      .from(calls)
      .where(
        and(
          eq(calls.tenantId, tenantId),
          eq(calls.direction, 'outbound'),
          gte(calls.startedAt, from),
          contactId ? eq(calls.contactId, contactId) : undefined
        )
      )
      .then(([row]) => row?.n ?? 0);

  if ((await outbound(since(DAY_MS), req.contactId)) >= CONTACT_CALL_CAPS.perDay) return true;
  if ((await outbound(since(7 * DAY_MS), req.contactId)) >= CONTACT_CALL_CAPS.perWeek) return true;
  const hourly = opts.tenantHourlyCallCap;
  return hourly !== undefined && (await outbound(since(HOUR_MS))) >= hourly;
}

async function logBlocked(
  tx: Tx,
  ctx: TenantContextInput,
  req: OutboundRequest,
  now: Date,
  decision: GateDecision
): Promise<void> {
  if (decision.allowed || ctx.readOnly) return;
  // A contact this tenant cannot see has nothing to hang an activity on.
  const [contact] = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(eq(contacts.id, req.contactId))
    .limit(1);
  if (!contact) return;
  await tx.insert(activities).values({
    tenantId: ctx.tenantId,
    contactId: req.contactId,
    type: 'system',
    summary: `blocked: ${decision.reason} (${req.channel})`,
    actorType: 'system',
    occurredAt: now.toISOString(),
    meta: {
      check: 'outbound_gate',
      channel: req.channel,
      module: req.module,
      purpose: req.purpose ?? null,
      allowed: false,
      reason: decision.reason,
      ruleVersion: STATE_RULES.version
    }
  });
}

/**
 * O-1: every allow or deny is a retained step with the rule code and rule version. This runs after
 * the decision is made and never changes it; a recorder failure is swallowed (the activities row and
 * the `contact_decisions` ledger remain the durable record). Read-only previews (`audit: false`)
 * are not recorded.
 */
async function recordGateRun(
  ctx: TenantContextInput,
  req: OutboundRequest,
  opts: OutboundGateOpts,
  decision: GateDecision
): Promise<void> {
  try {
    await withRun(
      {
        kind: 'outbound.gate',
        source: 'job',
        tenantId: ctx.tenantId,
        entity: { type: 'contact', id: req.contactId }
      },
      async (run) => {
        await run.step(
          'gate.decide',
          async () => ({
            allowed: decision.allowed,
            reason: decision.allowed ? null : decision.reason,
            ruleVersion: STATE_RULES.version,
            channel: req.channel,
            module: req.module,
            initiator: req.initiator ?? opts.initiator ?? 'user'
          }),
          { channel: req.channel, module: req.module, purpose: req.purpose ?? null }
        );
        run.link('contact', req.contactId, decision.allowed ? 'caused' : 'blocked');
      }
    );
  } catch {
    // Recording is best effort.
  }
}
