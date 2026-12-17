import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { contacts, emailSuppressions, tenants } from '../db/schema';
import { revokeConsent } from '../consent';
import { withTenant } from '../tenancy';
import { emitAddressExit } from './exit-events';
import { maskAddress, mergeSuppression, type SuppressionRow } from './suppression-rules';
import { normalizeAddress, verifyUnsubscribeToken } from './unsubscribe-token';

/**
 * Applies a verified unsubscribe token (SPEC-6-04 E-5): marketing-scope suppression, email consent
 * revoked for matching contacts. Idempotent: a repeat writes nothing. The tenant comes only from the
 * verified token. Returns null for any bad token.
 */
export async function recordUnsubscribe(
  secret: string | undefined,
  token: string,
  opts: { db?: Db; source?: 'unsubscribe_link' | 'one_click' } = {}
): Promise<{ tenantId: string; created: boolean } | null> {
  const claims = verifyUnsubscribeToken(secret, token);
  if (!claims) return null;
  const { tenantId } = claims;
  const address = normalizeAddress(claims.address);
  const created = await withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const [existing] = await tx
        .select({
          scope: emailSuppressions.scope,
          reason: emailSuppressions.reason
        })
        .from(emailSuppressions)
        .where(
          and(eq(emailSuppressions.tenantId, tenantId), eq(emailSuppressions.address, address))
        )
        .limit(1);
      const incoming: SuppressionRow = {
        scope: 'marketing',
        reason: 'unsubscribed'
      };
      const merged = mergeSuppression((existing as SuppressionRow) ?? null, incoming);
      if (existing) return false; // any existing row already blocks marketing; never downgrade it
      await tx.insert(emailSuppressions).values({
        tenantId,
        address,
        reason: merged.reason,
        scope: merged.scope,
        source: opts.source ?? 'unsubscribe_link',
        broadcastId: claims.broadcastId
      });
      const matches = await tx
        .select({ id: contacts.id })
        .from(contacts)
        .where(
          and(
            isNull(contacts.deletedAt),
            sql`(${contacts.primaryEmail} = ${address} or ${address} = any(${contacts.emails}))`
          )
        );
      for (const c of matches) {
        await revokeConsent(
          { tenantId, role: 'system' },
          {
            contactId: c.id,
            channel: 'email',
            source: 'email_link',
            capturedText: 'unsubscribed'
          },
          { tx }
        );
      }
      // SPEC-6-03: cancels any email sequence still running for these contacts.
      await emitAddressExit(tx, {
        tenantId,
        address,
        name: 'email.unsubscribed',
        reason: 'unsubscribed',
        contactIds: matches.map((c) => c.id)
      });
      return true;
    },
    { db: opts.db }
  );
  return { tenantId, created };
}

/** Tenant display name for the public pages. Null when the token is bad (one generic failure). */
export async function unsubscribePageContext(
  secret: string | undefined,
  token: string,
  opts: { db?: Db } = {}
): Promise<{ businessName: string; maskedAddress: string } | null> {
  const claims = verifyUnsubscribeToken(secret, token);
  if (!claims) return null;
  const name = await withTenant(
    { tenantId: claims.tenantId, role: 'system' },
    async (tx) => {
      const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      return t?.name ?? null;
    },
    { db: opts.db }
  );
  if (!name) return null;
  return { businessName: name, maskedAddress: maskAddress(claims.address) };
}
