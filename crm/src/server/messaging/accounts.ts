import { sql } from 'drizzle-orm';
import type { SmsAccountProvider } from '../adapters/sms/types';
import { ProviderError } from '../adapters/errors';
import { getWorkerDb, type Db, type Tx } from '../db/client';
import { emitEvent } from '../events';
import { readTenantSecret, writeTenantSecret } from '../secrets/store';
import { withTenant, type TenantContextInput } from '../tenancy';

// SPEC-1-01. One Twilio subaccount per tenant. Account administration is not a contact message and
// does not pass the outbound gate. The auth token is written only to tenant_secrets.

export type SmsAccountStatus =
  | 'not_created'
  | 'creating'
  | 'active'
  | 'suspended'
  | 'closed'
  | 'failed';

export type SmsAccountDeps = { provider: SmsAccountProvider; db?: Db; enabled?: boolean };

export class SubaccountsDisabledError extends Error {
  constructor() {
    super('Twilio subaccounts are switched off (TWILIO_SUBACCOUNTS_ENABLED).');
    this.name = 'SubaccountsDisabledError';
  }
}

const flag = (deps: SmsAccountDeps) =>
  deps.enabled ?? process.env.TWILIO_SUBACCOUNTS_ENABLED === 'true';

type Row = {
  id: string;
  account_sid: string | null;
  status: SmsAccountStatus;
  friendly_name: string;
};

async function slugOf(tx: Tx, tenantId: string): Promise<string> {
  const rows = await tx.execute<{ slug: string | null; id: string }>(
    sql`SELECT slug, id FROM tenants WHERE id = ${tenantId}`
  );
  const r = rows[0];
  return r?.slug ?? tenantId.slice(0, 8);
}

async function loadRow(tx: Tx, tenantId: string): Promise<Row | null> {
  const rows = await tx.execute<Row>(
    sql`SELECT id, account_sid, status, friendly_name FROM tenant_sms_accounts WHERE tenant_id = ${tenantId} FOR UPDATE`
  );
  return rows[0] ?? null;
}

export async function getSmsAccount(ctx: TenantContextInput, db?: Db) {
  return withTenant(ctx, async (tx) => loadRow(tx, ctx.tenantId), { db: db ?? getWorkerDb() });
}

/** Idempotent: an active account is returned; a crash after the provider create re-attaches by name. */
export async function provisionTenantSms(
  ctx: TenantContextInput,
  deps: SmsAccountDeps
): Promise<{ accountSid: string; created: boolean }> {
  if (!flag(deps)) throw new SubaccountsDisabledError();
  const db = deps.db ?? getWorkerDb();

  // Step 1: claim the row (committed before any provider call, so a crash leaves `creating`).
  const claimed = await withTenant(
    ctx,
    async (tx) => {
      let row = await loadRow(tx, ctx.tenantId);
      if (row?.status === 'active' && row.account_sid)
        return { kind: 'done' as const, sid: row.account_sid as string };
      if (!row) {
        const friendly = `kynetic-${await slugOf(tx, ctx.tenantId)}`;
        await tx.execute(
          sql`INSERT INTO tenant_sms_accounts (tenant_id, friendly_name, status) VALUES (${ctx.tenantId}, ${friendly}, 'creating')`
        );
        row = (await loadRow(tx, ctx.tenantId))!;
      } else {
        await tx.execute(
          sql`UPDATE tenant_sms_accounts SET status = 'creating', last_error = NULL, updated_at = now() WHERE id = ${row.id}`
        );
      }
      return { kind: 'todo' as const, friendly: row.friendly_name, id: row.id };
    },
    { db }
  );
  if (claimed.kind === 'done') return { accountSid: claimed.sid, created: false };

  // Step 2: provider call, outside any transaction. Look up by name first (replay rule).
  let created = false;
  let acct: { accountSid: string; authToken: string } | null = null;
  try {
    acct = await deps.provider.findSubaccountByFriendlyName(claimed.friendly);
    if (!acct) {
      acct = await deps.provider.createSubaccount({ friendlyName: claimed.friendly });
      created = true;
    }
  } catch (e) {
    await markFailed(ctx, db, claimed.id, e);
    throw e;
  }

  // Step 3: store token and sid, then mark active, in one transaction.
  const { accountSid, authToken } = acct;
  await withTenant(
    ctx,
    async (tx) => {
      await writeTenantSecret(
        tx,
        { tenantId: ctx.tenantId, provider: 'twilio', name: 'account_sid' },
        accountSid
      );
      await writeTenantSecret(
        tx,
        { tenantId: ctx.tenantId, provider: 'twilio', name: 'auth_token' },
        authToken
      );
      await tx.execute(
        sql`UPDATE tenant_sms_accounts SET account_sid = ${accountSid}, status = 'active', last_error = NULL, updated_at = now() WHERE id = ${claimed.id}`
      );
      await emitEvent(tx, {
        name: 'messaging.account_created',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { accountId: claimed.id }
      });
    },
    { db }
  );
  return { accountSid, created };
}

async function markFailed(ctx: TenantContextInput, db: Db, id: string, e: unknown) {
  const msg =
    e instanceof ProviderError
      ? `${e.code}: ${e.message}`
      : e instanceof Error
        ? e.message
        : 'error';
  await withTenant(
    ctx,
    async (tx) => {
      await tx.execute(
        sql`UPDATE tenant_sms_accounts SET status = 'failed', last_error = ${msg.slice(0, 300)}, updated_at = now() WHERE id = ${id}`
      );
    },
    { db }
  );
}

async function setStatus(
  ctx: TenantContextInput,
  deps: SmsAccountDeps,
  to: 'suspended' | 'closed' | 'active'
) {
  if (!flag(deps)) throw new SubaccountsDisabledError();
  const db = deps.db ?? getWorkerDb();
  const row = await withTenant(ctx, (tx) => loadRow(tx, ctx.tenantId), { db });
  if (!row?.account_sid) throw new Error('No texting account for this tenant');
  if (row.status === to) return;
  await deps.provider.setSubaccountStatus(row.account_sid, to);
  await withTenant(
    ctx,
    async (tx) => {
      await tx.execute(
        sql`UPDATE tenant_sms_accounts SET status = ${to}, updated_at = now(),
              closed_at = ${to === 'closed' ? sql`now()` : sql`closed_at`} WHERE id = ${row.id}`
      );
      await emitEvent(tx, {
        name: to === 'closed' ? 'messaging.account_closed' : 'messaging.account_suspended',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { accountId: row.id, status: to }
      });
    },
    { db }
  );
}

export const suspendTenantSms = (ctx: TenantContextInput, deps: SmsAccountDeps) =>
  setStatus(ctx, deps, 'suspended');
export const closeTenantSms = (ctx: TenantContextInput, deps: SmsAccountDeps) =>
  setStatus(ctx, deps, 'closed');

/** Worker-only: the subaccount credentials for provider calls. Never returned to a route. */
export async function readSmsCredentials(ctx: TenantContextInput, db?: Db) {
  return withTenant(
    ctx,
    async (tx) => {
      const sid = await readTenantSecret(tx, {
        tenantId: ctx.tenantId,
        provider: 'twilio',
        name: 'account_sid'
      });
      const token = await readTenantSecret(tx, {
        tenantId: ctx.tenantId,
        provider: 'twilio',
        name: 'auth_token'
      });
      return sid && token ? { accountSid: sid, authToken: token } : null;
    },
    { db: db ?? getWorkerDb() }
  );
}
