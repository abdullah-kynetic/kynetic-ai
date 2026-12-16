import { sql } from 'drizzle-orm';
import { getWorkerDb, type Db } from '../db/client';
import { emitEvent } from '../events';
import { withTenant, type TenantContextInput } from '../tenancy';
import { getSmsAccount, type SmsAccountDeps } from './accounts';

// SPEC-1-02. Buy and release a sending number inside the tenant's subaccount. Extends the existing
// phone_numbers table. New numbers start with a2p_status not_registered, so the gate keeps denying
// sends until SPEC-1-03 approves them.

export class NumberUnavailableError extends Error {
  constructor() {
    super('No number is available. Try another area code.');
    this.name = 'NumberUnavailableError';
  }
}

export type BuyResult =
  | { status: 'bought' | 'existing'; e164: string; id: string }
  | { status: 'refused'; reason: 'number_rent_cap' | 'no_account' };

export async function buyTenantNumber(
  ctx: TenantContextInput,
  input: { areaCode?: string },
  deps: SmsAccountDeps & { publicBaseUrl: string }
): Promise<BuyResult> {
  const db = deps.db ?? getWorkerDb();
  const account = await getSmsAccount(ctx, db);
  if (!account?.account_sid || account.status !== 'active')
    return { status: 'refused', reason: 'no_account' };

  // Idempotent: one sending number per tenant in v1.
  const existing = await withTenant(
    ctx,
    async (tx) =>
      (
        await tx.execute<{ id: string; e164: string }>(
          sql`SELECT id, e164 FROM phone_numbers WHERE tenant_id = ${ctx.tenantId}
              AND purpose IN ('sms','voice_sms') AND released_at IS NULL LIMIT 1`
        )
      )[0],
    { db }
  );
  if (existing) return { status: 'existing', e164: existing.e164, id: existing.id };

  const candidates = await deps.provider.searchLocalNumbers({ areaCode: input.areaCode, limit: 5 });
  // Skip numbers another tenant already owns, without saying who owns them.
  let chosen: (typeof candidates)[number] | undefined;
  for (const c of candidates) {
    const taken = await db.execute<{ tenant_id: string }>(
      sql`SELECT tenant_id FROM phone_number_tenant_lookup(${c.e164})`
    );
    if (!taken.length) {
      chosen = c;
      break;
    }
  }
  if (!chosen) throw new NumberUnavailableError();

  const monthlyEstimate = 115;
  const capped = await withTenant(
    ctx,
    async (tx) => {
      const r = await tx.execute<{ cap: number | null; rent: number }>(
        sql`SELECT (SELECT number_rent_cap_cents FROM tenant_messaging_settings WHERE tenant_id = ${ctx.tenantId}) AS cap,
                   coalesce((SELECT sum(monthly_cost_cents) FROM phone_numbers
                             WHERE tenant_id = ${ctx.tenantId} AND released_at IS NULL), 0)::int AS rent`
      );
      const { cap, rent } = r[0];
      if (cap != null && rent + monthlyEstimate > cap) {
        await tx.execute(
          sql`UPDATE tenant_sms_accounts SET last_error = 'number_rent_cap: purchase refused', updated_at = now()
              WHERE tenant_id = ${ctx.tenantId}`
        );
        return true;
      }
      return false;
    },
    { db }
  );
  if (capped) return { status: 'refused', reason: 'number_rent_cap' };

  const bought = await deps.provider.buyNumber({
    accountSid: account.account_sid,
    e164: chosen.e164,
    smsUrl: `${deps.publicBaseUrl}/api/hooks/twilio/inbound`,
    statusCallbackUrl: `${deps.publicBaseUrl}/api/hooks/twilio/status`
  });
  const id = await withTenant(
    ctx,
    async (tx) => {
      const rows = await tx.execute<{ id: string }>(
        sql`INSERT INTO phone_numbers (tenant_id, e164, provider, provider_sid, purpose, subaccount_id,
              capabilities, status, purchased_at, monthly_cost_cents, purchase_cost_cents, a2p_status)
            VALUES (${ctx.tenantId}, ${chosen.e164}, 'twilio', ${bought.providerSid}, 'sms', ${account.id},
              ${JSON.stringify(chosen.capabilities)}::jsonb, 'active', now(), ${bought.monthlyCostCents},
              ${bought.purchaseCostCents}, 'not_registered')
            RETURNING id`
      );
      await emitEvent(tx, {
        name: 'messaging.number_purchased',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { phoneNumberId: rows[0].id }
      });
      return rows[0].id;
    },
    { db }
  );
  return { status: 'bought', e164: chosen.e164, id };
}

export async function releaseTenantNumber(
  ctx: TenantContextInput,
  phoneNumberId: string,
  deps: SmsAccountDeps
): Promise<void> {
  const db = deps.db ?? getWorkerDb();
  const account = await getSmsAccount(ctx, db);
  const row = await withTenant(
    ctx,
    async (tx) =>
      (
        await tx.execute<{ provider_sid: string; released_at: string | null }>(
          sql`SELECT provider_sid, released_at FROM phone_numbers WHERE id = ${phoneNumberId}`
        )
      )[0],
    { db }
  );
  if (!row || row.released_at) return;
  if (account?.account_sid) {
    await deps.provider.releaseNumber({
      accountSid: account.account_sid,
      providerSid: row.provider_sid
    });
  }
  await withTenant(
    ctx,
    async (tx) => {
      await tx.execute(
        sql`UPDATE phone_numbers SET released_at = now(), status = 'released' WHERE id = ${phoneNumberId}`
      );
    },
    { db }
  );
}

export type { Db };
