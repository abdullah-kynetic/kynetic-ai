import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import { audit } from '../audit';
import type { Db, Tx } from '../db/client';
import {
  contacts,
  invoiceDeliveries,
  invoiceLinks,
  invoices,
  payments,
  tenants
} from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { getSmsProvider, sendEmailToContact, sendSms } from '../messaging';
import { requireModule } from '../modules';
import type { OutboundGateOpts } from '../outbound';
import { dateInZone } from '../quotes/dates';
import { newLinkToken } from '../quotes/links';
import { withTenant, type TenantContextInput } from '../tenancy';
import { moduleConfig } from './config';
import { loadInvoice } from './service';

// SPEC-3-05 section 7. Everything customer-facing here passes the outbound gate through sendSms or
// sendEmailToContact: the invoice link, the payment receipt and the single first reminder. A person
// clicks the send; receipts and the (opt-in) reminder are the only automatic messages, and they too
// pass the gate. INVOICES_SEND_ENABLED must be on.

export const sendInvoiceSchema = z.object({ channel: z.enum(['email', 'sms']) });
export type SendInvoiceResult =
  | { status: 'sent'; invoiceId: string; url: string }
  | { status: 'blocked'; reason: string; retryAt?: Date }
  | { status: 'failed'; errorCode: string };

export type SendInvoiceDeps = {
  db?: Db;
  now?: Date;
  gate?: OutboundGateOpts;
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider;
  flagEnabled?: boolean;
};

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;
const base = () => getEnv().APP_BASE_URL.replace(/\/$/, '');

async function newInvoiceLink(tx: Tx, invoiceId: string, now: Date) {
  const { token, tokenHash } = newLinkToken();
  await tx.insert(invoiceLinks).values({
    tenantId: sql`app_tenant_id()` as unknown as string,
    invoiceId,
    tokenHash,
    expiresAt: new Date(now.getTime() + 365 * 86_400_000).toISOString()
  });
  return { token, tokenHash };
}

type Dispatch = {
  contactId: string;
  channel: 'email' | 'sms';
  purpose: 'invoice' | 'receipt' | 'reminder';
  key: string;
  subject: string;
  text: string;
  actor: { type: 'user' | 'system'; id?: string };
};

async function dispatch(ctx: TenantContextInput, d: Dispatch, deps: SendInvoiceDeps, now: Date) {
  const common = {
    contactId: d.contactId,
    module: 'invoices' as const,
    purpose: d.purpose,
    idempotencyKey: d.key,
    actor: d.actor
  };
  return d.channel === 'sms'
    ? sendSms(
        ctx,
        { ...common, body: d.text },
        { provider: deps.smsProvider ?? getSmsProvider(), now, gate: deps.gate }
      )
    : sendEmailToContact(
        ctx,
        { ...common, subject: d.subject, body: d.text },
        { provider: deps.emailProvider, now, gate: deps.gate }
      );
}

async function recordDelivery(
  ctx: TenantContextInput,
  invoiceId: string,
  d: Pick<Dispatch, 'channel' | 'purpose'>,
  result: { status: string; reason?: string; errorCode?: string; messageId?: string },
  extra: Record<string, unknown>,
  now: Date,
  db?: Db
) {
  await withTenant(
    ctx,
    (tx) =>
      tx.insert(invoiceDeliveries).values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        invoiceId,
        channel: d.channel,
        purpose: d.purpose,
        gateDecision: {
          status: result.status,
          reason: result.reason ?? result.errorCode ?? null,
          ...extra
        },
        providerMessageId: result.messageId ?? null,
        sentAt: result.status === 'sent' ? now.toISOString() : null
      }),
    { db }
  );
}

export async function sendInvoice(
  ctx: TenantContextInput,
  invoiceId: string,
  input: z.input<typeof sendInvoiceSchema>,
  deps: SendInvoiceDeps = {}
): Promise<SendInvoiceResult> {
  const { channel } = sendInvoiceSchema.parse(input);
  if (ctx.role === 'system' || !ctx.userId) throw new AppError('FORBIDDEN');
  if (!(deps.flagEnabled ?? getEnv().INVOICES_SEND_ENABLED))
    return { status: 'blocked', reason: 'flag_off' };
  const now = deps.now ?? new Date();

  const prep = await withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'invoices', { tx });
      const { invoice } = await loadInvoice(tx, invoiceId);
      if (!['sent', 'viewed', 'partially_paid'].includes(invoice.status) || !invoice.contactId) {
        throw new AppError('CONFLICT', { message: 'Issue the invoice and add a customer first.' });
      }
      const [contact] = await tx
        .select({ firstName: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, invoice.contactId))
        .limit(1);
      const [tenant] = await tx
        .select({ name: tenants.name, tz: tenants.timezone })
        .from(tenants)
        .limit(1);
      const link = await newInvoiceLink(tx, invoiceId, now);
      return {
        invoice,
        firstName: contact?.firstName || 'there',
        business: tenant?.name ?? 'us',
        day: dateInZone(now, tenant?.tz ?? 'UTC'),
        link
      };
    },
    { db: deps.db }
  );
  const url = `${base()}/i/${prep.link.token}`;
  const balance = prep.invoice.totalMinor - prep.invoice.amountPaidMinor;
  const d: Dispatch = {
    contactId: prep.invoice.contactId!,
    channel,
    purpose: 'invoice',
    // Idempotent per invoice, channel and day.
    key: `invoice:${invoiceId}:${channel}:${prep.day}`,
    subject: `Invoice ${prep.invoice.number} from ${prep.business}`,
    text: `Hi ${prep.firstName}, invoice ${prep.invoice.number} from ${prep.business} is ready. Balance ${money(balance)}. View and pay here: ${url}`,
    actor: { type: 'user', id: ctx.userId }
  };
  const result = await dispatch(ctx, d, deps, now);
  const fields =
    result.status === 'blocked'
      ? { reason: result.reason }
      : result.status === 'failed'
        ? { errorCode: result.errorCode }
        : {};
  await recordDelivery(
    ctx,
    invoiceId,
    d,
    {
      status: result.status,
      ...fields,
      messageId: result.status === 'sent' ? result.messageId : undefined
    },
    {},
    now,
    deps.db
  );
  if (result.status !== 'sent') {
    // The link was never delivered: revoke that one link.
    await withTenant(
      ctx,
      (tx) =>
        tx
          .update(invoiceLinks)
          .set({ revokedAt: sql`now()` })
          .where(eq(invoiceLinks.tokenHash, prep.link.tokenHash)),
      { db: deps.db }
    );
    return result.status === 'blocked'
      ? { status: 'blocked', reason: result.reason, retryAt: result.retryAt }
      : { status: 'failed', errorCode: result.errorCode };
  }
  await withTenant(
    ctx,
    async (tx) => {
      await audit(tx, {
        action: 'invoice.send',
        entity: 'invoice',
        entityId: invoiceId,
        after: { channel }
      });
      await emitEvent(tx, {
        name: 'invoice.sent',
        tenantId: prep.invoice.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { invoiceId, channel }
      });
    },
    { db: deps.db }
  );
  return { status: 'sent', invoiceId, url };
}

/** Receipt after a payment, once per payment, through the gate. Job body for queue `invoice.receipt`. */
export async function sendReceipt(
  tenantId: string,
  paymentId: string,
  deps: SendInvoiceDeps & { channel?: 'email' | 'sms' } = {}
): Promise<'sent' | 'already_sent' | 'blocked' | 'failed' | 'flag_off' | 'not_found'> {
  if (!(deps.flagEnabled ?? getEnv().INVOICES_SEND_ENABLED)) return 'flag_off';
  const ctx: TenantContextInput = { tenantId, role: 'system' };
  const now = deps.now ?? new Date();
  const prep = await withTenant(
    ctx,
    async (tx) => {
      const [p] = await tx.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
      if (!p || p.status !== 'succeeded') return null;
      const { invoice } = await loadInvoice(tx, p.invoiceId);
      if (!invoice.contactId) return null;
      const dup = await tx
        .select({ id: invoiceDeliveries.id })
        .from(invoiceDeliveries)
        .where(
          and(
            eq(invoiceDeliveries.invoiceId, invoice.id),
            eq(invoiceDeliveries.purpose, 'receipt'),
            sql`${invoiceDeliveries.gateDecision}->>'paymentId' = ${paymentId}`,
            sql`${invoiceDeliveries.sentAt} is not null`
          )
        )
        .limit(1);
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const [contact] = await tx
        .select({ firstName: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, invoice.contactId))
        .limit(1);
      return {
        p,
        invoice,
        already: dup.length > 0,
        business: tenant?.name ?? 'us',
        firstName: contact?.firstName || 'there'
      };
    },
    { db: deps.db }
  );
  if (!prep) return 'not_found';
  if (prep.already) return 'already_sent';
  const channel = deps.channel ?? 'email';
  const d: Dispatch = {
    contactId: prep.invoice.contactId!,
    channel,
    purpose: 'receipt',
    key: `receipt:${paymentId}`,
    subject: `Receipt for invoice ${prep.invoice.number}`,
    text: `Hi ${prep.firstName}, we received your payment of ${money(prep.p.amountMinor)} for invoice ${prep.invoice.number}. Thank you, ${prep.business}.`,
    actor: { type: 'system' }
  };
  const result = await dispatch(ctx, d, deps, now);
  const fields =
    result.status === 'blocked'
      ? { reason: result.reason }
      : result.status === 'failed'
        ? { errorCode: result.errorCode }
        : {};
  await recordDelivery(
    ctx,
    prep.invoice.id,
    d,
    {
      status: result.status,
      ...fields,
      messageId: result.status === 'sent' ? result.messageId : undefined
    },
    { paymentId },
    now,
    deps.db
  );
  return result.status;
}

/** The one first reminder (SPEC-3-05 section 6): on unless the tenant sets first_reminder false (default on since 2026-12-23), due date + 1 day, still unpaid, through the gate. */
export async function sendFirstReminder(
  tenantId: string,
  invoiceId: string,
  deps: SendInvoiceDeps & { channel?: 'email' | 'sms' } = {}
): Promise<'sent' | 'skipped' | 'blocked' | 'failed' | 'flag_off'> {
  if (!(deps.flagEnabled ?? getEnv().INVOICES_SEND_ENABLED)) return 'flag_off';
  const ctx: TenantContextInput = { tenantId, role: 'system' };
  const now = deps.now ?? new Date();
  const prep = await withTenant(
    ctx,
    async (tx) => {
      const cfg = await moduleConfig(tx, 'invoices');
      if (cfg.first_reminder === false) return null;
      const [inv] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).limit(1);
      if (
        !inv ||
        !inv.contactId ||
        !inv.dueOn ||
        !['sent', 'viewed', 'partially_paid'].includes(inv.status)
      )
        return null;
      const [tenant] = await tx
        .select({ name: tenants.name, tz: tenants.timezone })
        .from(tenants)
        .limit(1);
      const today = dateInZone(now, tenant?.tz ?? 'UTC');
      const due = new Date(`${inv.dueOn}T00:00:00Z`).getTime() + 86_400_000;
      if (new Date(`${today}T00:00:00Z`).getTime() < due) return null;
      const prior = await tx
        .select({ id: invoiceDeliveries.id })
        .from(invoiceDeliveries)
        .where(
          and(eq(invoiceDeliveries.invoiceId, invoiceId), eq(invoiceDeliveries.purpose, 'reminder'))
        )
        .limit(1);
      if (prior.length > 0) return null;
      const [contact] = await tx
        .select({ firstName: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, inv.contactId))
        .limit(1);
      const link = await newInvoiceLink(tx, invoiceId, now);
      return {
        inv,
        business: tenant?.name ?? 'us',
        firstName: contact?.firstName || 'there',
        token: link.token
      };
    },
    { db: deps.db }
  );
  if (!prep) return 'skipped';
  const balance = prep.inv.totalMinor - prep.inv.amountPaidMinor;
  const channel = deps.channel ?? 'email';
  const d: Dispatch = {
    contactId: prep.inv.contactId!,
    channel,
    purpose: 'reminder',
    key: `reminder:${invoiceId}`,
    subject: `Reminder: invoice ${prep.inv.number}`,
    text: `Hi ${prep.firstName}, a friendly reminder that invoice ${prep.inv.number} from ${prep.business} has a balance of ${money(balance)}. Pay here: ${base()}/i/${prep.token}`,
    actor: { type: 'system' }
  };
  const result = await dispatch(ctx, d, deps, now);
  const fields =
    result.status === 'blocked'
      ? { reason: result.reason }
      : result.status === 'failed'
        ? { errorCode: result.errorCode }
        : {};
  await recordDelivery(
    ctx,
    invoiceId,
    d,
    {
      status: result.status,
      ...fields,
      messageId: result.status === 'sent' ? result.messageId : undefined
    },
    {},
    now,
    deps.db
  );
  return result.status;
}
