import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, count, eq } from 'drizzle-orm';
import { readN8nPushSecret } from '../admin/lead-webhooks';
import { getWorkerDb, type Db } from '../db/client';
import { subscribe, type EventEnvelope } from '../events';
import { eventHookDeliveries, runs, tenantModules, tenants } from '../db/schema';
import type { Keyring } from '../secrets/crypto';
import { withTenant } from '../tenancy';

export function signN8nEvent(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

/** SPEC-4-S1-02 v2: HMAC over `${timestamp}.${body}`, so a captured request cannot be replayed later. */
export function signN8nEventV2(body: string, timestamp: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export const HOOK_TOLERANCE_SECONDS = 300;

/** What a receiver does: recompute, compare in constant time, and reject a stale timestamp. */
export function verifyN8nEventV2(
  body: string,
  timestamp: string,
  signature: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > HOOK_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(signN8nEventV2(body, timestamp, secret));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Ids only (SPEC-4-S1-02 section 7): a payload with a contact-detail field is never pushed. */
const FORBIDDEN_PAYLOAD_KEYS = new Set(['phone', 'email', 'body', 'name']);
export function payloadViolations(value: unknown, path = ''): string[] {
  if (!value || typeof value !== 'object') return [];
  const out: string[] = [];
  for (const [k, v] of Object.entries(value)) {
    const here = path ? `${path}.${k}` : k;
    if (FORBIDDEN_PAYLOAD_KEYS.has(k.toLowerCase())) out.push(here);
    out.push(...payloadViolations(v, here));
  }
  return out;
}

/** Events a client's n8n may subscribe to in Stage 1. Names without an emit point yet simply never fire. */
export const HOOK_EVENTS = [
  'lead.created',
  'deal.stage_changed',
  'call.completed',
  'call.missed',
  'message.received',
  'consent.revoked',
  'consent.changed',
  'appointment.booked',
  'appointment.cancelled',
  'appointment.no_show',
  'quote.sent',
  'task.completed',
  'approval.decided'
] as const;

export function verifyN8nEvent(body: string, signature: string, secret: string): boolean {
  const expected = Buffer.from(signN8nEvent(body, secret), 'hex');
  const given = Buffer.from(signature, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function pushUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function deliver(
  env: EventEnvelope,
  opts: { db?: Db; fetcher?: typeof fetch; keyring?: Keyring } = {}
): Promise<void> {
  const db = opts.db ?? getWorkerDb();
  const subscriber = `n8n-${env.name.replaceAll('.', '-')}`;
  const record = (
    status: 'delivered' | 'failed' | 'skipped',
    extra: { httpStatus?: number; skipReason?: string; runId?: string; attempt?: number } = {}
  ) =>
    withTenant(
      { tenantId: env.tenantId, role: 'system' },
      (tx) =>
        tx.insert(eventHookDeliveries).values({
          tenantId: env.tenantId,
          eventId: env.id,
          eventName: env.name,
          subscriber,
          status,
          attempt: extra.attempt ?? 1,
          httpStatus: extra.httpStatus ?? null,
          skipReason: extra.skipReason ?? null,
          runId: extra.runId ?? null,
          // T4-A2: a failed attempt keeps the envelope (ids only, checked below) so it can be replayed.
          envelope: status === 'failed' ? env : null
        }),
      { db }
    );

  const target = await withTenant(
    { tenantId: env.tenantId, role: 'system' },
    async (tx) => {
      const [config] = await tx
        .select({ config: tenantModules.config })
        .from(tenantModules)
        .where(
          and(eq(tenantModules.tenantId, env.tenantId), eq(tenantModules.moduleKey, 'platform'))
        )
        .limit(1);
      const stored = config?.config as { n8nWebhookUrl?: unknown } | undefined;
      const url = pushUrl(stored?.n8nWebhookUrl);
      if (!url) return null;
      const [tenant] = await tx
        .select({ status: tenants.status })
        .from(tenants)
        .where(eq(tenants.id, env.tenantId))
        .limit(1);
      if (!tenant || tenant.status === 'suspended' || tenant.status === 'offboarded')
        return { skip: 'tenant_suspended' } as const;
      const secret = await readN8nPushSecret(tx, env.tenantId, { keyring: opts.keyring });
      return secret ? { url, secret } : ({ skip: 'secret_missing' } as const);
    },
    { db }
  );
  if (!target) return;
  if ('skip' in target) {
    await record('skipped', { skipReason: target.skip });
    return;
  }
  const violations = payloadViolations(env.payload);
  if (violations.length > 0) {
    await record('skipped', { skipReason: 'payload_not_ids_only' });
    return;
  }

  // The portal opens the run here; n8n reports back into it (SPEC-4-S1-04). A duplicate delivery of
  // the same event finds the same run.
  const correlationId = env.correlationId ?? crypto.randomUUID();
  const runId = await withTenant(
    { tenantId: env.tenantId, role: 'system' },
    async (tx) => {
      const ref = `${env.tenantId}:hook:${env.id}`;
      const [row] = await tx
        .insert(runs)
        .values({
          tenantId: env.tenantId,
          kind: 'n8n.execution',
          source: 'n8n',
          triggerRef: env.name,
          externalRef: ref,
          correlationId
        })
        .onConflictDoNothing()
        .returning({ id: runs.id });
      if (row) return row.id;
      const [existing] = await tx
        .select({ id: runs.id })
        .from(runs)
        .where(and(eq(runs.kind, 'n8n.execution'), eq(runs.externalRef, ref)))
        .limit(1);
      return existing?.id;
    },
    { db }
  );
  const [{ n }] = await withTenant(
    { tenantId: env.tenantId, role: 'system' },
    (tx) =>
      tx
        .select({ n: count() })
        .from(eventHookDeliveries)
        .where(
          and(
            eq(eventHookDeliveries.tenantId, env.tenantId),
            eq(eventHookDeliveries.eventId, env.id)
          )
        ),
    { db }
  );

  const body = JSON.stringify(env);
  const timestamp = String(Math.floor(Date.now() / 1000));
  let response: Response;
  try {
    response = await (opts.fetcher ?? fetch)(target.url, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'content-type': 'application/json',
        'x-kynetic-event-id': env.id,
        'x-kynetic-event-name': env.name,
        'x-kynetic-timestamp': timestamp,
        'x-kynetic-signature': signN8nEventV2(body, timestamp, target.secret),
        // Kept for one release so existing receivers keep verifying (SPEC-4-S1-02 section 5).
        'x-kynetic-signature-v1': signN8nEvent(body, target.secret),
        'x-kynetic-correlation-id': correlationId,
        ...(runId ? { 'x-kynetic-run-id': runId } : {})
      },
      body
    });
  } catch (e) {
    await record('failed', { runId, attempt: Number(n) + 1 });
    throw e;
  }
  await record(response.ok ? 'delivered' : 'failed', {
    httpStatus: response.status,
    runId,
    attempt: Number(n) + 1
  });
  if (!response.ok) throw new Error(`n8n event delivery failed: ${response.status}`);
}

export function registerN8nEventSubscribers(
  opts: { db?: Db; fetcher?: typeof fetch; keyring?: Keyring } = {}
): void {
  for (const name of HOOK_EVENTS) {
    // Subscribe to the producer's canonical event name. Prefixing this name used to make the
    // subscriber unreachable because emitEvent() queues `lead.created`, not `n8n.lead.created`.
    subscribe(name, `n8n-${name.replaceAll('.', '-')}`, (env) =>
      // Changes made through the service API never reach n8n.
      env.payload.origin === 'service-api' ? Promise.resolve() : deliver(env, opts)
    );
  }
}
