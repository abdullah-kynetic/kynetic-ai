import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { getDb, getWorkerDb, type Db, type Tx } from '../db/client';
import {
  billingInvoices,
  billingSubscriptions,
  ledgerEntries,
  ledgerTransactions,
  webhookEvents,
  webhookReplays
} from '../db/schema';
import { enqueue } from '../jobs';
import { withPlatform, withSystem } from '../tenancy';
import { setSessionContext } from '../tenancy/set-context';
import { postTransaction } from './ledger';
import { canTransition, type SubscriptionState } from './kynetic-billing-state';
import { verifyStripeSignature } from './signature';

// SPEC-3-01. Verify, store once, queue, then apply in the worker. Money state only ever changes from a
// verified, stored event; the HTTP route never calls the processor and never writes money tables.
export const STRIPE_PLATFORM_SOURCE = 'pay.stripe.platform';
export const MAX_MONEY_ATTEMPTS = 6;

export type StripeEvent = {
  id: string;
  type: string;
  created?: number;
  livemode?: boolean;
  account?: string;
  data: { object: Record<string, unknown> };
};

export type IngestResult =
  | {
      status: 'rejected';
      reason: 'missing' | 'malformed' | 'stale' | 'mismatch' | 'bad_body';
    }
  | { status: 'duplicate' }
  | { status: 'accepted'; id: string }
  | { status: 'ignored_live'; id: string };

function isUniqueViolation(e: unknown): boolean {
  const c = e as { code?: string; cause?: { code?: string } } | null;
  return c?.code === '23505' || c?.cause?.code === '23505';
}

export async function ingestMoneyWebhook(input: {
  rawBody: string;
  signatureHeader: string | null;
  secrets: string[];
  source?: string;
  livePermitted?: boolean;
  nowSec?: number;
  db?: Db;
}): Promise<IngestResult> {
  const sig = verifyStripeSignature(input.rawBody, input.signatureHeader, input.secrets, {
    nowSec: input.nowSec
  });
  if (!sig.ok) return { status: 'rejected', reason: sig.reason };
  let event: StripeEvent;
  try {
    event = JSON.parse(input.rawBody) as StripeEvent;
    if (typeof event.id !== 'string' || typeof event.type !== 'string' || !event.data?.object)
      throw new Error('shape');
  } catch {
    return { status: 'rejected', reason: 'bad_body' };
  }
  const live = event.livemode === true;
  const ignore = live && !input.livePermitted;
  const source = input.source ?? STRIPE_PLATFORM_SOURCE;
  const id = randomUUID();
  const db = input.db ?? getDb();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(webhookEvents).values({
        id,
        source,
        externalId: event.id,
        payload: event as never,
        eventType: event.type,
        providerAccount: event.account ?? null,
        livemode: live,
        providerCreatedAt: event.created ? new Date(event.created * 1000).toISOString() : null,
        status: ignore ? 'ignored' : 'received'
      });
      if (!ignore) await enqueue('webhook.process', { webhookEventId: id, source }, { tx });
    });
  } catch (e) {
    if (isUniqueViolation(e)) return { status: 'duplicate' };
    throw e;
  }
  return ignore ? { status: 'ignored_live', id } : { status: 'accepted', id };
}

export type MoneyDeps = {
  db?: Db;
  /** Tenant whose books hold Kynetic's own billing (tenant zero). Resolved by the caller. */
  booksTenantId: string;
  now?: () => Date;
};

const INVOICE_RANK: Record<string, number> = {
  open: 1,
  uncollectible: 2,
  void: 2,
  paid: 3
};
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0;
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const iso = (sec: unknown): string | null =>
  typeof sec === 'number' && sec > 0 ? new Date(sec * 1000).toISOString() : null;

async function findSubscriptionByCustomer(tx: Tx, customer: string) {
  const [row] = await tx
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.stripeCustomerId, customer))
    .limit(1);
  return row ?? null;
}

async function upsertInvoice(
  tx: Tx,
  sub: { tenantId: string; id: string },
  obj: Record<string, unknown>,
  status: 'open' | 'paid' | 'void' | 'uncollectible'
) {
  const stripeId = str(obj.id);
  if (!stripeId) throw new Error('invoice without id');
  const meta = (obj.metadata ?? {}) as Record<string, unknown>;
  const kind = meta.kind === 'setup' || meta.kind === 'monthly' ? meta.kind : 'other';
  const [existing] = await tx
    .select()
    .from(billingInvoices)
    .where(eq(billingInvoices.stripeInvoiceId, stripeId))
    .limit(1);
  // Move only forward by status rank (SPEC-3-01 step 4): a late "open" never undoes "paid".
  const finalStatus =
    existing && (INVOICE_RANK[existing.status] ?? 0) > (INVOICE_RANK[status] ?? 0)
      ? existing.status
      : status;
  const values = {
    tenantId: sub.tenantId,
    subscriptionId: sub.id,
    stripeInvoiceId: stripeId,
    kind,
    amountDueMinor: num(obj.amount_due),
    amountPaidMinor: Math.max(num(obj.amount_paid), existing?.amountPaidMinor ?? 0),
    status: finalStatus,
    hostedInvoiceUrl: str(obj.hosted_invoice_url),
    paidAt: finalStatus === 'paid' ? (existing?.paidAt ?? new Date().toISOString()) : null
  };
  if (existing) {
    await tx.update(billingInvoices).set(values).where(eq(billingInvoices.id, existing.id));
  } else {
    await tx.insert(billingInvoices).values(values);
  }
  return { stripeId, finalStatus, amountPaid: values.amountPaidMinor };
}

async function setSubscriptionState(
  tx: Tx,
  sub: { id: string; state: string },
  to: SubscriptionState,
  extra: Partial<{
    pastDueSince: string | null;
    currentPeriodEnd: string | null;
  }> = {}
) {
  if (sub.state !== to && !canTransition(sub.state as SubscriptionState, to)) return;
  await tx
    .update(billingSubscriptions)
    .set({ state: to, updatedAt: new Date().toISOString(), ...extra })
    .where(eq(billingSubscriptions.id, sub.id));
}

async function applyEvent(
  tx: Tx,
  event: StripeEvent,
  deps: MoneyDeps,
  clientTenantId: string
): Promise<'applied' | 'ignored'> {
  // One database transaction per event (SPEC-3-01 section 6) that touches two tenants: the client's
  // billing rows and the books tenant's ledger. The session tenant is switched inside the transaction.
  const as = (id: string) =>
    setSessionContext(tx, { tenantId: id, role: 'system', readOnly: false });
  const post = async (input: Parameters<typeof postTransaction>[1]) => {
    await as(deps.booksTenantId);
    try {
      return await postTransaction(tx, input);
    } finally {
      await as(clientTenantId);
    }
  };
  await as(clientTenantId);

  const obj = event.data.object;
  const t = event.type;
  const occurredAt = iso(event.created) ?? (deps.now?.() ?? new Date()).toISOString();

  if (t.startsWith('invoice.')) {
    const customer = str(obj.customer);
    const sub = customer ? await findSubscriptionByCustomer(tx, customer) : null;
    if (!sub) throw new Error('unrouted');
    const status =
      t === 'invoice.paid'
        ? 'paid'
        : t === 'invoice.voided'
          ? 'void'
          : t === 'invoice.marked_uncollectible'
            ? 'uncollectible'
            : 'open';
    if (
      ![
        'invoice.created',
        'invoice.finalized',
        'invoice.paid',
        'invoice.payment_failed',
        'invoice.voided',
        'invoice.marked_uncollectible'
      ].includes(t)
    )
      return 'ignored';
    const inv = await upsertInvoice(tx, sub, obj, status);
    if (t === 'invoice.paid' && inv.amountPaid > 0) {
      // Keys come from the invoice, not the event, so two events for one invoice cannot double-post.
      await post({
        tenantId: deps.booksTenantId,
        counterpartyTenantId: sub.tenantId,
        kind: 'invoice',
        sourceType: 'stripe_invoice',
        idempotencyKey: `inv:${inv.stripeId}:issued`,
        occurredAt,
        verified: true,
        entries: [
          { account: 'receivable', side: 'debit', amountMinor: inv.amountPaid },
          { account: 'revenue', side: 'credit', amountMinor: inv.amountPaid }
        ]
      });
      await post({
        tenantId: deps.booksTenantId,
        counterpartyTenantId: sub.tenantId,
        kind: 'payment',
        sourceType: 'stripe_invoice',
        idempotencyKey: `inv:${inv.stripeId}:paid`,
        occurredAt,
        verified: true,
        memo: str(obj.charge) ?? inv.stripeId,
        entries: [
          {
            account: 'processor_cash',
            side: 'debit',
            amountMinor: inv.amountPaid
          },
          {
            account: 'receivable',
            side: 'credit',
            amountMinor: inv.amountPaid
          }
        ]
      });
      await setSubscriptionState(tx, sub, 'active', { pastDueSince: null });
    }
    if (t === 'invoice.payment_failed') {
      await setSubscriptionState(tx, sub, 'past_due', {
        pastDueSince: sub.pastDueSince ?? occurredAt
      });
    }
    return 'applied';
  }

  if (t.startsWith('customer.subscription.')) {
    const customer = str(obj.customer);
    const sub = customer ? await findSubscriptionByCustomer(tx, customer) : null;
    if (!sub) throw new Error('unrouted');
    const created = event.created ? new Date(event.created * 1000) : null;
    // Ignore an event older than one already applied.
    if (created && sub.lastEventProviderCreated && new Date(sub.lastEventProviderCreated) > created)
      return 'applied';
    const stripeStatus = str(obj.status);
    const period = iso(obj.current_period_end);
    if (t === 'customer.subscription.deleted' || stripeStatus === 'canceled') {
      await setSubscriptionState(tx, sub, 'canceled', {
        currentPeriodEnd: period
      });
    } else if (stripeStatus === 'active' || stripeStatus === 'trialing') {
      await setSubscriptionState(tx, sub, 'active', {
        currentPeriodEnd: period,
        pastDueSince: null
      });
    } else if (stripeStatus === 'past_due' || stripeStatus === 'unpaid') {
      await setSubscriptionState(tx, sub, 'past_due', {
        currentPeriodEnd: period,
        pastDueSince: sub.pastDueSince ?? occurredAt
      });
    }
    await tx
      .update(billingSubscriptions)
      .set({
        stripeSubscriptionId: sub.stripeSubscriptionId ?? str(obj.id),
        lastEventProviderCreated: created ? created.toISOString() : sub.lastEventProviderCreated
      })
      .where(eq(billingSubscriptions.id, sub.id));
    return 'applied';
  }

  if (t === 'charge.refunded') {
    const customer = str(obj.customer);
    const sub = customer ? await findSubscriptionByCustomer(tx, customer) : null;
    if (!sub) throw new Error('unrouted');
    const chargeId = str(obj.id);
    if (!chargeId) throw new Error('charge without id');
    const total = num(obj.amount_refunded);
    await as(deps.booksTenantId);
    const [prior] = await tx
      .select({
        n: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}), 0)`
      })
      .from(ledgerTransactions)
      .innerJoin(ledgerEntries, eq(ledgerEntries.transactionId, ledgerTransactions.id))
      .where(
        and(
          eq(ledgerTransactions.tenantId, deps.booksTenantId),
          eq(ledgerTransactions.sourceType, 'stripe_refund'),
          eq(ledgerTransactions.memo, chargeId),
          eq(ledgerEntries.account, 'refunds')
        )
      );
    await as(clientTenantId);
    const delta = total - Number(prior?.n ?? 0);
    if (delta > 0) {
      await post({
        tenantId: deps.booksTenantId,
        counterpartyTenantId: sub.tenantId,
        kind: 'refund',
        sourceType: 'stripe_refund',
        idempotencyKey: `charge:${chargeId}:refund:${total}`,
        occurredAt,
        verified: true,
        memo: chargeId,
        entries: [
          { account: 'refunds', side: 'debit', amountMinor: delta },
          { account: 'processor_cash', side: 'credit', amountMinor: delta }
        ]
      });
    }
    return 'applied';
  }

  // Disputes and other types are stored and ignored in v1 (see BUILD-NOTES).
  return 'ignored';
}

/** Runs one stored money event in the worker. Idempotent: a redelivery after success returns early. */
export async function processMoneyEvent(
  webhookEventId: string,
  deps: MoneyDeps
): Promise<'processed' | 'already_processed' | 'ignored'> {
  const db = deps.db ?? getWorkerDb();
  const [row] = await db
    .select()
    .from(webhookEvents)
    .where(eq(webhookEvents.id, webhookEventId))
    .limit(1);
  if (!row) throw new Error(`webhook_events row ${webhookEventId} not found`);
  if (row.processedAt) return 'already_processed';
  if (row.livemode) {
    await db
      .update(webhookEvents)
      .set({ status: 'ignored', processedAt: new Date().toISOString() })
      .where(eq(webhookEvents.id, row.id));
    return 'ignored';
  }
  const event = row.payload as StripeEvent;
  try {
    const customer = str((event.data.object as Record<string, unknown>).customer);
    const clientTenantId = customer
      ? await withSystem(
          async (tx) => {
            const r = await tx.execute(sql`select billing_route_customer(${customer}) as t`);
            return (r[0] as { t: string | null } | undefined)?.t ?? null;
          },
          { db }
        )
      : null;
    if (!clientTenantId) {
      if (
        !event.type.startsWith('invoice.') &&
        !event.type.startsWith('customer.subscription.') &&
        event.type !== 'charge.refunded'
      ) {
        await db
          .update(webhookEvents)
          .set({ status: 'ignored', processedAt: new Date().toISOString() })
          .where(eq(webhookEvents.id, row.id));
        return 'ignored';
      }
      throw new Error('unrouted');
    }
    const outcome = await db.transaction(async (tx) => {
      const result = await applyEvent(tx, event, deps, clientTenantId);
      await tx
        .update(webhookEvents)
        .set({
          status: result === 'applied' ? 'processed' : 'ignored',
          processedAt: new Date().toISOString(),
          lastError: null,
          tenantId: clientTenantId
        })
        .where(eq(webhookEvents.id, row.id));
      return result;
    });
    return outcome === 'applied' ? 'processed' : 'ignored';
  } catch (e) {
    const unrouted = e instanceof Error && e.message === 'unrouted';
    const attempts = row.attempts + 1;
    const dead = attempts >= MAX_MONEY_ATTEMPTS;
    await db
      .update(webhookEvents)
      .set({
        attempts,
        status: dead ? 'dead' : unrouted ? 'unrouted' : 'failed',
        deadAt: dead ? new Date().toISOString() : null,
        lastError: e instanceof Error ? e.message.slice(0, 500) : 'unknown error'
      })
      .where(eq(webhookEvents.id, row.id));
    throw e;
  }
}

/** Admin replay of a dead, failed or unrouted event. A processed event needs force=true (safe: idempotent). */
export async function replayMoneyWebhook(input: {
  webhookEventId: string;
  requestedBy: string;
  reason: string;
  force?: boolean;
  db?: Db;
}): Promise<{ replayed: boolean }> {
  const db = input.db ?? getWorkerDb();
  return withPlatform(
    { userId: input.requestedBy, role: 'admin' },
    async (tx) => {
      const [row] = await tx
        .select()
        .from(webhookEvents)
        .where(eq(webhookEvents.id, input.webhookEventId))
        .limit(1);
      // Money events only: other sources keep their own replay (admin_replay_webhook).
      if (!row || !row.source.startsWith('pay.')) return { replayed: false };
      const replayable = ['dead', 'failed', 'unrouted'].includes(row.status);
      if (!replayable && !(input.force && row.status === 'processed')) return { replayed: false };
      await tx
        .update(webhookEvents)
        .set({
          status: 'received',
          attempts: 0,
          lastError: null,
          deadAt: null,
          processedAt: null
        })
        .where(eq(webhookEvents.id, row.id));
      await tx.insert(webhookReplays).values({
        webhookEventId: row.id,
        tenantId: row.tenantId,
        requestedBy: input.requestedBy,
        reason: input.reason
      });
      await enqueue('webhook.process', { webhookEventId: row.id, source: row.source }, { tx });
      return { replayed: true };
    },
    { db }
  );
}
