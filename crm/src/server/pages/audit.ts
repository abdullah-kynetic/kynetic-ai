import { sql } from 'drizzle-orm';
import { runPublishChecks } from '@/lib/public-surface/checks';
import { getWorkerDb, type Db } from '../db/client';
import { registerWorker, scheduleRecurring } from '../jobs';
import { brandFor } from '../public-render/page';
import { withSystem, withTenant } from '../tenancy';
import { loadPublicPage, renderPublicPage } from './index';
import { activeWaivers } from './waivers';

// SPEC-5-07 step 3: the weekly synthetic check of live landing pages. Each published page is loaded
// and rendered exactly as the public /p route serves it (in process, no outside call), the publish
// checks run again, and the results are appended to page_check_results with `source: weekly`.
// Suspended and offboarded businesses are skipped. A page whose current version already has weekly
// results from the last 6 days is skipped, so a second run in the same week writes nothing.

/** Mondays 09:30 UTC. */
export const PUBLIC_AUDIT_CRON = '30 9 * * 1';
const RECENT_DAYS = 6;

export type PublicAuditResult = { pages: number; checked: number; skipped: number; failed: number };

export async function runPublicAudit(
  deps: { db?: Db; now?: () => Date } = {}
): Promise<PublicAuditResult> {
  const db = deps.db ?? getWorkerDb();
  const now = (deps.now ?? (() => new Date()))();
  const since = new Date(now.getTime() - RECENT_DAYS * 86_400_000);
  const pages = Array.from(
    await withSystem(
      (tx) =>
        tx.execute<{
          tenant_id: string;
          tenant_slug: string;
          page_id: string;
          page_slug: string;
          version_id: string;
        }>(sql`select * from public_audit_pages()`),
      { db }
    )
  );
  const out: PublicAuditResult = { pages: pages.length, checked: 0, skipped: 0, failed: 0 };
  for (const p of pages) {
    const ctx = { tenantId: p.tenant_id, role: 'system' as const };
    const done = await withTenant(
      ctx,
      (tx) =>
        tx.execute<{ n: number }>(
          sql`select count(*)::int as n from page_check_results
               where surface_kind = 'page' and surface_id = ${p.page_id} and version_id = ${p.version_id}
                 and detail->>'source' = 'weekly' and checked_at > ${since.toISOString()}::timestamptz`
        ),
      { db }
    );
    if (Number(Array.from(done)[0]?.n ?? 0) > 0) {
      out.skipped += 1;
      continue;
    }
    const page = await loadPublicPage(p.tenant_slug, p.page_slug, { db });
    if (!page || page.versionId !== p.version_id) {
      // Unpublished or republished between the two reads; next week picks up the live version.
      out.skipped += 1;
      continue;
    }
    const html = renderPublicPage(page, page.forms, page.bookingAvailable).html;
    // Same weight inputs as publish: only the images the page's hero blocks use.
    const used = page.blocks.flatMap((b) =>
      b.type === 'hero' && b.imageAssetId ? [b.imageAssetId] : []
    );
    const assets = (page.assets ?? []) as { id: string; sizeBytes?: number }[];
    const sizes = assets.filter((a) => used.includes(a.id)).map((a) => Number(a.sizeBytes ?? 0));
    const report = runPublishChecks({
      html,
      kind: 'page',
      brand: brandFor(page.brandColor),
      imageBytes: sizes.reduce((n, s) => n + s, 0),
      heroBytes: Math.max(0, ...sizes)
    });
    const failed = await withTenant(
      ctx,
      async (tx) => {
        // A failing check under a Kynetic admin's unexpired waiver is stored as a fail with the
        // waiver named, and does not count as a failed page.
        const waived = await activeWaivers(tx, { kind: 'page', id: p.page_id }, now);
        for (const c of report.results)
          await tx.execute(
            sql`insert into page_check_results (tenant_id, surface_kind, surface_id, version_id, "check", status, detail, checked_at)
                values (${p.tenant_id}, 'page', ${p.page_id}, ${p.version_id}, ${c.check}, ${c.status},
                        ${JSON.stringify({ ...c.detail, source: 'weekly', ...(c.status === 'fail' && waived.has(c.check) ? { waiverId: waived.get(c.check) } : {}) })}::jsonb,
                        ${now.toISOString()}::timestamptz)`
          );
        return report.results.some((c) => c.status === 'fail' && !waived.has(c.check));
      },
      { db }
    );
    out.checked += 1;
    if (failed) out.failed += 1;
  }
  return out;
}

export async function registerPublicAuditWorker(): Promise<void> {
  await registerWorker('public.audit', async () => {
    await runPublicAudit();
  });
}

export async function schedulePublicAudit(): Promise<void> {
  await scheduleRecurring('worker', 'public.audit', PUBLIC_AUDIT_CRON, {}, 'public-audit-weekly');
}
