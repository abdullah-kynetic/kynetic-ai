import { sql } from 'drizzle-orm';
import type { A2pProviderStatus, A2pSubmission } from '../adapters/sms/types';
import { getWorkerDb, type Db } from '../db/client';
import { emitEvent } from '../events';
import { writeTenantSecret } from '../secrets/store';
import { withTenant, type TenantContextInput } from '../tenancy';
import { getSmsAccount, type SmsAccountDeps } from './accounts';

// SPEC-1-03. A2P 10DLC registration state machine. Real submission waits for counsel (DN-09); this
// code runs against the stub provider only. The full EIN goes to tenant_secrets, never a column.

export type A2pStatus =
  | 'not_started'
  | 'submitted'
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'suspended';

/** Registration status to phone_numbers.a2p_status (not_started maps to not_registered). */
export function numberStatusFor(s: A2pStatus): string {
  return s === 'not_started' ? 'not_registered' : s;
}

// Plain reasons for rejection codes. Codes are [K] until verified against Twilio's current list.
const REJECTION_REASONS: Record<string, string> = {
  '30882': 'The business details did not match the tax record. Check the legal name and EIN.',
  '30883': 'The website could not be verified. Add a public page that shows the business.',
  '30884': 'The sample messages were not clear enough. Show a real example with the business name.',
  '30885': 'The opt-in description was missing or unclear. Explain how people agree to be texted.',
  '30886': 'The use case did not match the sample messages.',
  '30887': 'The campaign needs proof of consent. Add a link to the opt-in form.',
  '30888': 'The business address could not be verified.',
  '30889': 'The registration was flagged for review by the carriers.'
};
export const KNOWN_REJECTION_CODES = Object.keys(REJECTION_REASONS);

export function rejectionReason(code: string | undefined | null): string {
  if (!code) return 'The carriers rejected the registration without a reason.';
  return REJECTION_REASONS[code] ?? `The carriers rejected the registration (code ${code}).`;
}

export type SubmitInput = A2pSubmission & {
  ein: string;
  address?: Record<string, string>;
  contactName?: string;
  contactEmail?: string;
  optInProofUrl?: string;
};

export async function submitA2pRegistration(
  ctx: TenantContextInput,
  input: SubmitInput,
  deps: SmsAccountDeps
): Promise<{ registrationId: string; status: A2pStatus }> {
  const db = deps.db ?? getWorkerDb();
  const account = await getSmsAccount(ctx, db);
  if (!account?.account_sid || account.status !== 'active')
    throw new Error('No active texting account');
  const result = await deps.provider.submitA2p({
    accountSid: account.account_sid,
    submission: input
  });
  return withTenant(
    ctx,
    async (tx) => {
      await writeTenantSecret(
        tx,
        { tenantId: ctx.tenantId, provider: 'twilio', name: 'ein' },
        input.ein
      );
      const prev = await tx.execute<{ n: number }>(
        sql`SELECT coalesce(max(attempt), 0)::int AS n FROM a2p_registrations WHERE tenant_id = ${ctx.tenantId}`
      );
      const rows = await tx.execute<{ id: string }>(
        sql`INSERT INTO a2p_registrations (tenant_id, subaccount_id, status, business_legal_name, ein_last4,
              business_address, website, contact_name, contact_email, use_case, sample_messages,
              opt_in_description, opt_in_proof_url, profile_sid, brand_sid, campaign_sid, submitted_at, attempt)
            VALUES (${ctx.tenantId}, ${account.id}, 'submitted', ${input.businessLegalName},
              ${input.ein.slice(-4)}, ${JSON.stringify(input.address ?? {})}::jsonb, ${input.website ?? null},
              ${input.contactName ?? null}, ${input.contactEmail ?? null}, ${input.useCase},
              ${JSON.stringify(input.sampleMessages)}::jsonb, ${input.optInDescription},
              ${input.optInProofUrl ?? null}, ${result.sids?.profileSid ?? null},
              ${result.sids?.brandSid ?? null}, ${result.sids?.campaignSid ?? null}, now(),
              ${prev[0].n + 1})
            RETURNING id`
      );
      await tx.execute(
        sql`UPDATE phone_numbers SET a2p_status = 'submitted' WHERE tenant_id = ${ctx.tenantId} AND released_at IS NULL`
      );
      return { registrationId: rows[0].id, status: 'submitted' as const };
    },
    { db }
  );
}

/** Applies a provider status. A repeat of the same status changes nothing and emits nothing. */
export async function applyA2pStatus(
  ctx: TenantContextInput,
  next: A2pProviderStatus,
  db = getWorkerDb()
): Promise<{ changed: boolean }> {
  return withTenant(
    ctx,
    async (tx) => {
      const cur = await tx.execute<{ id: string; status: A2pStatus }>(
        sql`SELECT id, status FROM a2p_registrations WHERE tenant_id = ${ctx.tenantId}
            ORDER BY attempt DESC LIMIT 1 FOR UPDATE`
      );
      const reg = cur[0];
      if (!reg || reg.status === next.status) return { changed: false };
      const reason = next.status === 'rejected' ? rejectionReason(next.rejectionCode) : null;
      await tx.execute(
        sql`UPDATE a2p_registrations SET status = ${next.status}, rejection_code = ${next.rejectionCode ?? null},
              rejection_reason = ${reason}, updated_at = now(),
              decided_at = ${next.status === 'approved' || next.status === 'rejected' ? sql`now()` : sql`decided_at`}
            WHERE id = ${reg.id}`
      );
      await tx.execute(
        sql`UPDATE phone_numbers SET a2p_status = ${numberStatusFor(next.status)}
            WHERE tenant_id = ${ctx.tenantId} AND released_at IS NULL`
      );
      await emitEvent(tx, {
        name: 'messaging.a2p_status_changed',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: { registrationId: reg.id, status: next.status }
      });
      return { changed: true };
    },
    { db }
  );
}

/** What the client may see: never claims texting is on, and never says "live", before approval (A6). */
export function clientFacingA2pText(s: A2pStatus): string {
  return s === 'approved'
    ? 'Texting is approved and ready.'
    : s === 'rejected' || s === 'suspended'
      ? 'Texting is paused. We are working on it.'
      : 'Texting is being set up and is not turned on yet.';
}

/** SPEC-1-03-A6: the client's view of its own registration, read under its own tenant scope. */
export async function a2pClientView(
  ctx: TenantContextInput,
  db?: Db
): Promise<{ status: A2pStatus; text: string }> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = await tx.execute<{ status: A2pStatus }>(
        sql`SELECT status FROM a2p_registrations ORDER BY updated_at DESC LIMIT 1`
      );
      const status = rows[0]?.status ?? 'not_started';
      return { status, text: clientFacingA2pText(status) };
    },
    { db }
  );
}
