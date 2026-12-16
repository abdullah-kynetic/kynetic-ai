import { createHash } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { ConsentChannel } from '../consent/types';
import type { Db } from '../db/client';
import { consentWordings } from '../db/schema';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-5-02. Wordings are append only: editing creates version N+1, saving the same text again
// returns the existing latest version.

export type WordingElement =
  | 'business_name'
  | 'message_kinds'
  | 'frequency'
  | 'rates'
  | 'stop_help'
  | 'privacy_terms'
  | 'not_condition'
  | 'sender_and_unsubscribe'
  | 'automated_technology';

const CHECKS: Record<WordingElement, RegExp> = {
  business_name: /\S/, // checked against the business name by the caller
  message_kinds: /messages?|texts?|updates?|offers?|reminders?/i,
  frequency: /message frequency varies/i,
  rates: /message and data rates may apply/i,
  stop_help: /reply stop[^.]*help|stop to (cancel|opt)/i,
  privacy_terms: /privacy/i,
  not_condition: /not a condition|isn'?t a condition|no purchase/i,
  sender_and_unsubscribe: /unsubscribe/i,
  automated_technology: /automated|autodial|prerecorded|artificial/i
};

const REQUIRED: Record<ConsentChannel, WordingElement[]> = {
  sms: ['message_kinds', 'frequency', 'rates', 'stop_help', 'privacy_terms', 'not_condition'],
  email: ['sender_and_unsubscribe'],
  phone_call: ['automated_technology']
};

/** A keyword check, a convenience only: counsel approval is the real gate (OQ-5-03). */
export function missingElements(
  channel: ConsentChannel,
  text: string,
  businessName?: string
): WordingElement[] {
  const missing = REQUIRED[channel].filter((e) => !CHECKS[e].test(text));
  if (channel === 'sms' && businessName && !text.toLowerCase().includes(businessName.toLowerCase()))
    missing.unshift('business_name');
  return missing;
}

export type CreateWordingInput = {
  key: string;
  channel: ConsentChannel;
  text: string;
  businessName?: string;
};

export async function createConsentWording(
  ctx: TenantContextInput,
  input: CreateWordingInput,
  opts: { db?: Db } = {}
) {
  if (!['owner', 'admin'].includes(ctx.role)) throw new AppError('FORBIDDEN');
  if (!/^[a-z0-9_]{3,40}$/.test(input.key) || input.text.length < 20 || input.text.length > 1500)
    throw new AppError('VALIDATION_FAILED', { fieldErrors: { text: ['length'] } });
  const missing = missingElements(input.channel, input.text, input.businessName);
  if (missing.length)
    throw new AppError('VALIDATION_FAILED', {
      fieldErrors: { text: missing.map((m) => `missing:${m}`) }
    });
  await requireModule(ctx, 'forms', opts);
  const sha = createHash('sha256').update(input.text, 'utf8').digest('hex');
  return withTenant(
    ctx,
    async (tx) => {
      // Two authors cannot both pick version N+1.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${ctx.tenantId}:${input.key}`}))`
      );
      const [latest] = await tx
        .select()
        .from(consentWordings)
        .where(eq(consentWordings.key, input.key))
        .orderBy(desc(consentWordings.version))
        .limit(1);
      if (latest && latest.textSha256 === sha && latest.channel === input.channel) return latest;
      const required = Object.fromEntries(REQUIRED[input.channel].map((e) => [e, true]));
      const [row] = await tx
        .insert(consentWordings)
        .values({
          tenantId: ctx.tenantId,
          key: input.key,
          version: (latest?.version ?? 0) + 1,
          channel: input.channel,
          text: input.text,
          requiredElements: required,
          createdBy: ctx.userId
        })
        .returning();
      return row!;
    },
    opts
  );
}

export async function listConsentWordings(
  ctx: TenantContextInput,
  filter: { key?: string } = {},
  opts: { db?: Db } = {}
) {
  return withTenant(
    ctx,
    (tx) =>
      tx
        .select()
        .from(consentWordings)
        .where(filter.key ? and(eq(consentWordings.key, filter.key)) : undefined)
        .orderBy(consentWordings.key, desc(consentWordings.version)),
    opts
  );
}

/** Latest version of each wording key, used when a form version is published. */
export async function latestWordingsByKey(
  ctx: TenantContextInput,
  keys: string[],
  opts: { db?: Db } = {}
) {
  const rows = await listConsentWordings(ctx, {}, opts);
  const out = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (keys.includes(r.key) && !out.has(r.key)) out.set(r.key, r);
  return out;
}
