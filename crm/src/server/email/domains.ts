import { and, eq, ne, sql } from 'drizzle-orm';
import type { EmailProvider } from '../adapters/email/types';
import { ProviderError } from '../adapters/errors';
import { getWorkerDb } from '../db/client';
import { emailSendingDomains, emailSenders } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { withTenant, type TenantContextInput } from '../tenancy';
import { validateSendingDomain, validateSender } from './domain-validation';
import type { EmailStream } from './suppression-rules';
import { raiseUpgradeAlerts } from './upgrade-alerts';

// SPEC-6-01. Business logic for per-tenant sending domains. The provider is injected, so tests use the
// fake and nothing here reaches Resend unless a caller passes the real adapter. Flag: EMAIL_DOMAINS_ENABLED.

export class EmailDomainError extends Error {
  constructor(
    readonly code:
      | 'MODULE_OFF'
      | 'VALIDATION_FAILED'
      | 'CONFLICT'
      | 'PLAN_LIMIT'
      | 'PROVIDER_UNAVAILABLE'
      | 'DOMAIN_NOT_VERIFIED'
      | 'NOT_FOUND',
    message: string
  ) {
    super(message);
    this.name = 'EmailDomainError';
  }
}

type Deps = { provider: EmailProvider; now?: Date; flagOn?: boolean; limit?: number };
const enabled = (d: Deps) => d.flagOn ?? getEnv().EMAIL_DOMAINS_ENABLED;

export async function createSendingDomain(
  ctx: TenantContextInput,
  input: { stream: EmailStream; domain: string },
  deps: Deps
) {
  if (!enabled(deps)) throw new EmailDomainError('MODULE_OFF', 'Email domains are not on yet.');
  const v = validateSendingDomain(input.domain);
  if (!v.ok) throw new EmailDomainError('VALIDATION_FAILED', v.reason);
  const limit = deps.limit ?? getEnv().EMAIL_PLATFORM_DOMAIN_LIMIT;

  // Counting every tenant needs the unrestricted platform view (the table is tenant-scoped under RLS).
  const total = await platformDomainCount();
  const existing = await withTenant(ctx, (tx) =>
    tx
      .select()
      .from(emailSendingDomains)
      .where(
        and(
          eq(emailSendingDomains.stream, input.stream),
          ne(emailSendingDomains.status, 'suspended')
        )
      )
      .limit(1)
  );
  if (existing[0]?.domain === v.domain) return existing[0]; // idempotent
  if (total >= limit) {
    await withTenant(ctx, (tx) =>
      emitEvent(tx, {
        name: 'email.upgrade_recommended',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { reason: 'domain_limit', limit }
      })
    );
    // SPEC-6-02-A15: the admin alert, once a day however many clients ask.
    await raiseUpgradeAlerts(['domain_limit_reached']);
    throw new EmailDomainError(
      'PLAN_LIMIT',
      'The email plan has no room for another domain. Kynetic has been told.'
    );
  }

  let created;
  try {
    created = await deps.provider.createDomain(v.domain);
  } catch (e) {
    if (e instanceof ProviderError && e.code === 'domain_rejected')
      throw new EmailDomainError('CONFLICT', 'That domain cannot be added.');
    throw new EmailDomainError('PROVIDER_UNAVAILABLE', 'Could not reach the email service.');
  }
  try {
    return await withTenant(ctx, async (tx) => {
      const [row] = await tx
        .insert(emailSendingDomains)
        .values({
          tenantId: ctx.tenantId,
          stream: input.stream,
          domain: v.domain,
          resendDomainId: created.id,
          records: created.records,
          status: 'pending',
          lastCheckedAt: (deps.now ?? new Date()).toISOString()
        })
        .returning();
      await emitEvent(tx, {
        name: 'email.domain_created',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { domainId: row.id, stream: input.stream }
      });
      return row;
    });
  } catch (e) {
    // same message for "taken by another tenant" and "you already have one": no owner leak
    if (isUniqueViolation(e))
      throw new EmailDomainError('CONFLICT', 'That domain cannot be added.');
    throw e;
  }
}

function isUniqueViolation(e: unknown): boolean {
  const code = (x: unknown) => (x as { code?: string } | null)?.code;
  return code(e) === '23505' || code((e as { cause?: unknown } | null)?.cause) === '23505';
}

async function platformDomainCount(): Promise<number> {
  const rows = await getWorkerDb().execute<{ n: string }>(
    sql`select email_domain_count()::text as n`
  );
  return Number(rows[0]?.n ?? 0);
}

/** Polls the provider and records the status. Safe to repeat; the provider's answer wins. */
export async function refreshSendingDomain(ctx: TenantContextInput, id: string, deps: Deps) {
  const [row] = await withTenant(ctx, (tx) =>
    tx.select().from(emailSendingDomains).where(eq(emailSendingDomains.id, id)).limit(1)
  );
  if (!row?.resendDomainId) throw new EmailDomainError('NOT_FOUND', 'Domain not found.');
  const now = (deps.now ?? new Date()).toISOString();
  let status = row.status;
  let records = row.records;
  let lastError: string | null = null;
  try {
    const d = await deps.provider.getDomain(row.resendDomainId);
    status = row.status === 'suspended' ? 'suspended' : d.status;
    records = d.records;
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'transient') lastError = e.code;
    else throw new EmailDomainError('PROVIDER_UNAVAILABLE', 'Could not reach the email service.');
  }
  return withTenant(ctx, async (tx) => {
    const [next] = await tx
      .update(emailSendingDomains)
      .set({
        status,
        records,
        lastCheckedAt: now,
        lastError,
        verifiedAt: status === 'verified' ? (row.verifiedAt ?? now) : row.verifiedAt,
        updatedAt: now
      })
      .where(eq(emailSendingDomains.id, id))
      .returning();
    if (next.status !== row.status) {
      await emitEvent(tx, {
        name: 'email.domain_status_changed',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { domainId: id, from: row.status, to: next.status }
      });
    }
    return next;
  });
}

/** SPEC-6-01 section 7: a send for this stream needs a verified domain. Calls no provider. */
export async function checkSendingDomain(
  ctx: TenantContextInput,
  stream: EmailStream
): Promise<{ ok: true; domain: string } | { ok: false; reason: 'email_domain_not_verified' }> {
  const [row] = await withTenant(ctx, (tx) =>
    tx
      .select({ domain: emailSendingDomains.domain })
      .from(emailSendingDomains)
      .where(
        and(eq(emailSendingDomains.stream, stream), eq(emailSendingDomains.status, 'verified'))
      )
      .limit(1)
  );
  return row
    ? { ok: true, domain: row.domain }
    : { ok: false, reason: 'email_domain_not_verified' };
}

export async function saveSender(
  ctx: TenantContextInput,
  input: {
    stream: EmailStream;
    localPart: string;
    fromName: string;
    replyTo?: string;
    businessAddress?: string;
  }
) {
  const v = validateSender(input);
  if (!v.ok) throw new EmailDomainError('VALIDATION_FAILED', v.reason);
  return withTenant(ctx, async (tx) => {
    const [dom] = await tx
      .select({ id: emailSendingDomains.id })
      .from(emailSendingDomains)
      .where(
        and(
          eq(emailSendingDomains.stream, input.stream),
          eq(emailSendingDomains.status, 'verified')
        )
      )
      .limit(1);
    if (!dom) throw new EmailDomainError('DOMAIN_NOT_VERIFIED', 'Verify your domain first.');
    await tx
      .update(emailSenders)
      .set({ isDefault: false })
      .where(eq(emailSenders.stream, input.stream));
    const [row] = await tx
      .insert(emailSenders)
      .values({
        tenantId: ctx.tenantId,
        stream: input.stream,
        domainId: dom.id,
        fromName: input.fromName,
        localPart: input.localPart,
        replyTo: input.replyTo ?? null,
        businessAddress: input.businessAddress ?? null,
        isDefault: true
      })
      .returning();
    return row;
  });
}
