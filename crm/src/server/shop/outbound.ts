import { eq } from 'drizzle-orm';
import { contacts, users } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { sendEmailToContact, sendSms } from '../messaging';
import { getSmsProvider } from '../messaging/provider';
import { isModuleEnabled, ModuleDisabledError } from '../modules';
import { requestReview, reviewMessage } from '../reviews';
import type { TenantContextInput } from '../tenancy';
import { bringBackEmail, getCustomers } from './customers';
import { shopRun, type ShopOpts } from './guard';
import { getToday } from './today';

export type ShopSendResult =
  | { status: 'sent' }
  | { status: 'blocked'; reason: string }
  | { status: 'skipped'; reason: string };

const one = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

function fromSend(result: { status: string; reason?: string; errorCode?: string }): ShopSendResult {
  if (result.status === 'sent') return { status: 'sent' };
  return { status: 'blocked', reason: result.reason ?? result.errorCode ?? 'blocked' };
}

/**
 * Texts the customer when a shop job changes stage. Service-api moves do not call this.
 * `sendSms` hits the outbound gate first, so with outbound off this records a blocked attempt
 * and never calls the provider.
 */
export async function sendShopStatusText(
  ctx: TenantContextInput,
  input: { contactId: string | null; dealId: string; stageName: string },
  opts: ShopOpts = {}
): Promise<ShopSendResult> {
  if (ctx.readOnly || !input.contactId) return { status: 'skipped', reason: 'no_contact' };
  if (!(await isModuleEnabled(ctx, 'shop_ops', opts)))
    return { status: 'skipped', reason: 'module_off' };
  const body = `Your car is now ${input.stageName}. We will keep you posted. Reply STOP to opt out.`;
  try {
    const result = await sendSms(
      ctx,
      {
        contactId: input.contactId,
        module: 'crm',
        body,
        idempotencyKey: `shop-status:${input.dealId}:${input.stageName}:${Date.now()}`,
        purpose: 'shop_job_status',
        actor: ctx.userId ? { type: 'user', id: ctx.userId } : { type: 'system' }
      },
      { provider: getSmsProvider() }
    );
    return fromSend(result);
  } catch {
    return { status: 'blocked', reason: 'provider_unavailable' };
  }
}

/** Emails the bring-back note. Every picked-up customer gets the same wording. No star filter. */
export async function sendBringBack(
  ctx: TenantContextInput,
  contactId: string,
  opts: ShopOpts = {}
): Promise<ShopSendResult> {
  if (ctx.readOnly || !ctx.userId) throw new AppError('FORBIDDEN');
  const { customers, businessName } = await getCustomers(ctx, opts);
  const chosen = customers.find((c) => c.id === contactId && c.pickedUp);
  if (!chosen) throw new AppError('NOT_FOUND');
  const email = bringBackEmail({
    firstName: chosen.name.split(' ')[0] || chosen.name,
    businessName,
    vehicle: chosen.lastJobLabel
  });
  const result = await sendEmailToContact(ctx, {
    contactId,
    module: 'crm',
    subject: email.subject,
    body: email.body,
    idempotencyKey: `shop-bring-back:${contactId}`,
    purpose: 'shop_bring_back',
    actor: { type: 'user', id: ctx.userId }
  });
  return fromSend(result);
}

/**
 * Asks every picked-up customer for a review. Nothing about a rating decides who is included.
 * The queue is `requestReview`. While outbound is off, each person also goes through `sendSms`
 * or `sendEmailToContact` so the gate records the blocked attempt and the provider is not called.
 */
export async function askShopReviews(
  ctx: TenantContextInput,
  opts: ShopOpts & { reviewUrl?: string | null } = {}
): Promise<{ queued: number; blocked: number }> {
  if (ctx.readOnly || !ctx.userId) throw new AppError('FORBIDDEN');
  const { customers, businessName } = await getCustomers(ctx, opts);
  const outboundOff = !getEnv().OUTBOUND_ENABLED;
  let queued = 0;
  let blocked = 0;
  for (const customer of customers) {
    if (!customer.pickedUp) continue;
    const channel = customer.phone ? 'sms' : customer.email ? 'email' : null;
    if (!channel) continue;
    try {
      await requestReview(ctx, { contactId: customer.id, channel }, opts);
      queued += 1;
    } catch (error) {
      if (error instanceof ModuleDisabledError) {
        // The queue needs the reviews module. The gate attempt below still records the kill switch.
      } else if (!(error instanceof AppError) || error.code !== 'CONFLICT') {
        throw error;
      }
    }
    if (!outboundOff) continue;
    const url = opts.reviewUrl && opts.reviewUrl.startsWith('https://') ? opts.reviewUrl : null;
    const body = url
      ? reviewMessage(customer.name.split(' ')[0] || customer.name, businessName, url)
      : `Hi ${customer.name.split(' ')[0] || customer.name}, thanks for choosing ${businessName}. If you have a minute, would you leave us a review? Reply STOP to opt out.`;
    const result =
      channel === 'sms'
        ? await sendSms(
            ctx,
            {
              contactId: customer.id,
              module: 'opm',
              body,
              idempotencyKey: `shop-review:${customer.id}:${Date.now()}`,
              purpose: 'review_request',
              actor: { type: 'user', id: ctx.userId }
            },
            { provider: getSmsProvider() }
          )
        : await sendEmailToContact(ctx, {
            contactId: customer.id,
            module: 'opm',
            subject: `A quick favor from ${businessName}`,
            body,
            idempotencyKey: `shop-review:${customer.id}:${Date.now()}`,
            purpose: 'review_request',
            actor: { type: 'user', id: ctx.userId }
          });
    if (result.status === 'blocked') blocked += 1;
  }
  return { queued, blocked };
}

/** Emails today's shop numbers to the contact that uses the signed-in person's email. */
export async function sendAwaySummaryNow(
  ctx: TenantContextInput,
  opts: ShopOpts = {}
): Promise<ShopSendResult> {
  if (ctx.readOnly || !ctx.userId) throw new AppError('FORBIDDEN');
  const today = await getToday(ctx, opts);
  const t = today.tiles;
  const body = [
    `${one(t.carsInShop, 'car')} in the shop.`,
    `${one(t.newLeads, 'new lead')} waiting for a quote.`,
    `${one(t.quotesWaiting, 'quote')} out with customers.`,
    `${one(t.callsAnsweredWeek, 'call')} answered this week.`,
    `$${Math.round(t.moneyInWeekCents / 100).toLocaleString('en-US')} in this week.`
  ].join('\n');
  const contactId = await shopRun(ctx, opts, async (tx) => {
    const [me] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, ctx.userId!))
      .limit(1);
    if (!me?.email) return null;
    const [row] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.primaryEmail, me.email))
      .limit(1);
    return row?.id ?? null;
  });
  if (!contactId) return { status: 'blocked', reason: 'no_address' };
  const result = await sendEmailToContact(ctx, {
    contactId,
    module: 'crm',
    subject: 'Shop summary',
    body,
    idempotencyKey: `shop-summary:${ctx.tenantId}:${contactId}`,
    purpose: 'shop_away_summary',
    actor: { type: 'user', id: ctx.userId }
  });
  return fromSend(result);
}
