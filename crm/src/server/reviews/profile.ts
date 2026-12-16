import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { audit } from '../audit';
import type { Tx } from '../db/client';
import { reviewProfiles } from '../db/schema';

// SPEC-2-08 Part A. The link is checked for shape only; the server never calls Google.
export const REVIEW_LINK_HOSTS = [
  'g.page',
  'search.google.com',
  'www.google.com',
  'maps.app.goo.gl',
  'g.co'
] as const;

export function validateReviewUrl(raw: string): string | null {
  if (raw.length > 500) return null;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  return (REVIEW_LINK_HOSTS as readonly string[]).includes(u.hostname) ? u.toString() : null;
}

export const reviewProfileSchema = z.strictObject({
  googleReviewUrl: z.string().min(1).max(500)
});

export async function saveReviewProfile(
  tx: Tx,
  input: z.input<typeof reviewProfileSchema>,
  userId: string | null = null
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const v = reviewProfileSchema.parse(input);
  const url = validateReviewUrl(v.googleReviewUrl);
  if (!url) return { ok: false, error: "That doesn't look like a Google review link." };
  await tx
    .insert(reviewProfiles)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      googleReviewUrl: url,
      connectionStatus: 'link_only',
      updatedBy: userId
    })
    .onConflictDoUpdate({
      target: reviewProfiles.tenantId,
      set: {
        googleReviewUrl: url,
        connectionStatus: 'link_only',
        updatedAt: new Date().toISOString(),
        updatedBy: userId
      }
    });
  await audit(tx, {
    action: 'review.profile',
    entity: 'review_profile',
    entityId: 'profile',
    after: { host: new URL(url).hostname }
  });
  return { ok: true, url };
}

/** review_profile first, then the legacy opm.config.review_url. */
export async function getReviewLink(tx: Tx): Promise<string | null> {
  const rows = await tx.execute<{ url: string | null }>(sql`
    select coalesce(
      (select google_review_url from review_profiles where tenant_id = app_tenant_id()),
      (select config ->> 'review_url' from tenant_modules
        where tenant_id = app_tenant_id() and module_key = 'opm')
    ) as url`);
  const url = Array.from(rows)[0]?.url;
  return url && url.startsWith('https://') ? url : null;
}
