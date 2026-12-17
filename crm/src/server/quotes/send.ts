import { assertTaxAcknowledged } from '../tax/settings';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { EmailProvider } from '../adapters/email';
import type { SmsProvider } from '../adapters/sms/types';
import { audit } from '../audit';
import type { Db } from '../db/client';
import { contacts, quotes, tenants } from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { emitEvent } from '../events';
import { getSmsProvider, sendEmailToContact, sendSms } from '../messaging';
import { requireModule } from '../modules';
import type { OutboundGateOpts } from '../outbound';
import { withTenant, type TenantContextInput } from '../tenancy';
import { sha256Hex } from './links';
import { createQuoteLink, loadQuote, revokeQuoteLinks } from './service';

// SPEC-3-04 sections 5, 7 and 9. A quote goes out only by a person's click: the caller must be a signed
// in user (service tokens and the system role are refused), the module and QUOTES_SEND_ENABLED must be
// on, and the message passes the outbound gate (consent, DNC, quiet hours, OUTBOUND_ENABLED). When the
// gate refuses, or the provider fails, the quote stays a draft and nothing is marked sent.

export const sendQuoteSchema = z.object({ channel: z.enum(['email', 'sms']) });

export type SendQuoteResult =
  | { status: 'sent'; quoteId: string; url: string }
  | { status: 'blocked'; reason: string; retryAt?: Date }
  | { status: 'failed'; errorCode: string };

export type SendQuoteDeps = {
  db?: Db;
  now?: Date;
  gate?: OutboundGateOpts;
  smsProvider?: SmsProvider;
  emailProvider?: EmailProvider;
  flagEnabled?: boolean;
};

const money = (minor: number) => `$${(minor / 100).toFixed(2)}`;

export async function sendQuote(
  ctx: TenantContextInput,
  quoteId: string,
  input: z.input<typeof sendQuoteSchema>,
  deps: SendQuoteDeps = {}
): Promise<SendQuoteResult> {
  const { channel } = sendQuoteSchema.parse(input);
  if (ctx.role === 'system' || !ctx.userId) throw new AppError('FORBIDDEN');
  if (!(deps.flagEnabled ?? getEnv().QUOTES_SEND_ENABLED)) {
    return { status: 'blocked', reason: 'flag_off' };
  }
  const now = deps.now ?? new Date();

  const prep = await withTenant(
    ctx,
    async (tx) => {
      await requireModule(ctx, 'quotes', { tx });
      const { quote, lines } = await loadQuote(tx, quoteId);
      if (quote.status !== 'draft') throw new AppError('CONFLICT', { message: 'Already sent.' });
      if (lines.filter((l) => !l.optional).length === 0 || !quote.contactId) {
        throw new AppError('CONFLICT', { message: 'Add a customer and at least one line first.' });
      }
      await assertTaxAcknowledged(tx, quote.taxMinor);
      const [contact] = await tx
        .select({ firstName: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, quote.contactId))
        .limit(1);
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const link = await createQuoteLink(tx, quote, now);
      return {
        quote,
        firstName: contact?.firstName || 'there',
        business: tenant?.name ?? 'us',
        link
      };
    },
    { db: deps.db }
  );

  const url = `${getEnv().APP_BASE_URL.replace(/\/$/, '')}/q/${prep.link.token}`;
  const text = `Hi ${prep.firstName}, here is your quote ${prep.quote.number} from ${prep.business} for ${money(prep.quote.totalMinor)}. View and accept it here: ${url}`;
  const base = {
    contactId: prep.quote.contactId!,
    module: 'quotes' as const,
    purpose: 'quote',
    // One send per quote revision.
    idempotencyKey: `quote:${prep.quote.id}:${prep.quote.revision}`,
    actor: { type: 'user' as const, id: ctx.userId }
  };
  const result =
    channel === 'sms'
      ? await sendSms(
          ctx,
          { ...base, body: text },
          { provider: deps.smsProvider ?? getSmsProvider(), now, gate: deps.gate }
        )
      : await sendEmailToContact(
          ctx,
          { ...base, subject: `Your quote ${prep.quote.number} from ${prep.business}`, body: text },
          { provider: deps.emailProvider, now, gate: deps.gate }
        );

  if (result.status !== 'sent') {
    // The link was never delivered: revoke it so it cannot be guessed into use.
    await withTenant(
      ctx,
      async (tx) => {
        await revokeQuoteLinks(tx, prep.quote.id);
        await audit(tx, {
          action: 'quote.send_failed',
          entity: 'quote',
          entityId: prep.quote.id,
          after: {
            status: result.status,
            reason: result.status === 'blocked' ? result.reason : result.errorCode
          }
        });
      },
      { db: deps.db }
    );
    return result.status === 'blocked'
      ? { status: 'blocked', reason: result.reason, retryAt: result.retryAt }
      : { status: 'failed', errorCode: result.errorCode };
  }

  await withTenant(
    ctx,
    async (tx) => {
      await tx
        .update(quotes)
        .set({
          status: 'sent',
          sentAt: now.toISOString(),
          termsHash: sha256Hex(prep.quote.termsText ?? ''),
          updatedAt: sql`now()`
        })
        .where(and(eq(quotes.id, prep.quote.id), eq(quotes.status, 'draft')));
      await audit(tx, {
        action: 'quote.send',
        entity: 'quote',
        entityId: prep.quote.id,
        after: { channel }
      });
      await emitEvent(tx, {
        name: 'quote.sent',
        tenantId: prep.quote.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { quoteId: prep.quote.id, channel }
      });
    },
    { db: deps.db }
  );
  return { status: 'sent', quoteId: prep.quote.id, url };
}
