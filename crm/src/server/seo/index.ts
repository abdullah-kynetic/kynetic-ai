// SPEC-SEO: full SEO tracking for one client. A Kynetic admin does the work and records it; the owner
// reads it. This module never contacts a person: it imports nothing from messaging, outbound, email,
// sms or voice code (tested), and a report stays a draft until an admin reviews it.
import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { getSeoProvider, SEO_DIRECTORIES } from '../adapters/seo';
import { audit } from '../audit';
import type { Actor } from '../auth/permissions';
import type { Db, Tx } from '../db/client';
import {
  seoChecklistItems,
  seoCitations,
  seoKeywords,
  seoRankSnapshots,
  seoReports
} from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput } from '../validation';

type Opts = { db?: Db; tx?: Tx };
const run = <T>(ctx: TenantContextInput, opts: Opts, fn: (tx: Tx) => Promise<T>) =>
  opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });

/** Same rule as presence: only an authenticated Kynetic admin acting in the tenant may write. */
function requireAdmin(ctx: TenantContextInput, actor: Actor) {
  if (
    actor.kyneticRole !== 'admin' ||
    actor.userId !== ctx.userId ||
    ctx.role !== 'admin' ||
    ctx.readOnly
  )
    throw new AppError('FORBIDDEN');
}

export const MAX_ACTIVE_KEYWORDS = 25;

export const SEO_CHECKLIST_TEMPLATE = [
  {
    key: 'tech_https',
    category: 'technical',
    title: 'Site loads over HTTPS with no mixed content'
  },
  { key: 'tech_mobile', category: 'technical', title: 'Pages work well on a phone' },
  {
    key: 'tech_speed',
    category: 'technical',
    title: 'Pages load fast (largest content under 2.5 seconds)'
  },
  {
    key: 'tech_sitemap',
    category: 'technical',
    title: 'Sitemap and robots file are in place and correct'
  },
  {
    key: 'page_titles',
    category: 'on_page',
    title: 'Every page has a unique title and description'
  },
  { key: 'page_h1', category: 'on_page', title: 'Every page has one clear main heading' },
  {
    key: 'page_services',
    category: 'on_page',
    title: 'One page for each service the business sells'
  },
  { key: 'page_alt', category: 'on_page', title: 'Photos have descriptive alt text' },
  { key: 'local_gbp', category: 'local', title: 'Google Business Profile is complete and current' },
  { key: 'local_nap', category: 'local', title: 'Name, address and phone match everywhere' },
  { key: 'local_citations', category: 'local', title: 'Listed in the main directories' },
  { key: 'content_post', category: 'content', title: 'One new post or project page this month' },
  { key: 'content_areas', category: 'content', title: 'A page for each city in the service area' },
  {
    key: 'rep_reviewlink',
    category: 'reputation',
    title: 'The review link is easy to find on the site'
  }
] as const;

const STATUSES = ['todo', 'in_progress', 'done', 'needs_attention', 'not_applicable'] as const;
const statusSchema = z.enum(STATUSES);
const keywordSchema = z.strictObject({
  keyword: z.string().trim().min(1).max(120),
  location: z.string().trim().max(120).default('')
});
export type SeoKeywordInput = z.input<typeof keywordSchema>;
const notesSchema = z.string().max(2000);

/** Creates the template checklist once. Later calls add nothing and keep edits. Admin only. */
export async function ensureSeoChecklist(
  ctx: TenantContextInput,
  actor: Actor,
  opts: Opts = {}
): Promise<{ created: number }> {
  requireAdmin(ctx, actor);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const rows = await tx
      .insert(seoChecklistItems)
      .values(
        SEO_CHECKLIST_TEMPLATE.map((t, i) => ({
          tenantId: ctx.tenantId,
          itemKey: t.key,
          category: t.category,
          title: t.title,
          sortOrder: (i + 1) * 10
        }))
      )
      .onConflictDoNothing()
      .returning({ id: seoChecklistItems.id });
    if (rows.length)
      await audit(tx, {
        action: 'seo.checklist_created',
        entity: 'seo_checklist',
        after: { created: rows.length }
      });
    return { created: rows.length };
  });
}

export async function setSeoItemStatus(
  ctx: TenantContextInput,
  actor: Actor,
  id: string,
  input: { status: (typeof STATUSES)[number]; notes?: string },
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  parseInput(z.uuid(), id);
  const status = parseInput(statusSchema, input.status);
  const notes = input.notes === undefined ? undefined : parseInput(notesSchema, input.notes);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [before] = await tx
      .select()
      .from(seoChecklistItems)
      .where(and(eq(seoChecklistItems.id, id), eq(seoChecklistItems.tenantId, ctx.tenantId)))
      .limit(1);
    if (!before) throw new AppError('NOT_FOUND');
    const [row] = await tx
      .update(seoChecklistItems)
      .set({
        status,
        ...(notes === undefined ? {} : { notes }),
        doneAt: status === 'done' ? (before.doneAt ?? new Date().toISOString()) : null,
        updatedAt: new Date().toISOString()
      })
      .where(eq(seoChecklistItems.id, id))
      .returning();
    await audit(tx, {
      action: 'seo.item_status',
      entity: 'seo_checklist_item',
      entityId: id,
      before: { status: before.status },
      after: { status }
    });
    return row!;
  });
}

export async function addSeoKeyword(
  ctx: TenantContextInput,
  actor: Actor,
  input: SeoKeywordInput,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  const value = parseInput(keywordSchema, input);
  const keyword = value.keyword.toLowerCase();
  const location = value.location.toLowerCase();
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(seoKeywords)
      .where(eq(seoKeywords.active, true));
    if (n >= MAX_ACTIVE_KEYWORDS)
      throw new AppError('CONFLICT', {
        message: `At most ${MAX_ACTIVE_KEYWORDS} keywords can be tracked at once.`
      });
    const [row] = await tx
      .insert(seoKeywords)
      .values({ tenantId: ctx.tenantId, keyword, location })
      .onConflictDoUpdate({
        target: [seoKeywords.tenantId, seoKeywords.keyword, seoKeywords.location],
        set: { active: true }
      })
      .returning();
    await audit(tx, {
      action: 'seo.keyword_added',
      entity: 'seo_keyword',
      entityId: row!.id,
      after: { keyword, location }
    });
    return row!;
  });
}

/** Stops tracking a keyword. Its old snapshots stay, so past reports still add up. */
export async function removeSeoKeyword(
  ctx: TenantContextInput,
  actor: Actor,
  id: string,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  parseInput(z.uuid(), id);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [row] = await tx
      .update(seoKeywords)
      .set({ active: false })
      .where(and(eq(seoKeywords.id, id), eq(seoKeywords.tenantId, ctx.tenantId)))
      .returning();
    if (!row) throw new AppError('NOT_FOUND');
    await audit(tx, { action: 'seo.keyword_removed', entity: 'seo_keyword', entityId: id });
    return row;
  });
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Runs the rank and citation checks with the stub provider. Needs SEO_ENABLED. A second run on the same
 * day replaces the day's values instead of adding rows.
 */
export async function runSeoChecks(
  ctx: TenantContextInput,
  actor: Actor,
  opts: Opts & { on?: string } = {}
) {
  requireAdmin(ctx, actor);
  if (getEnv().SEO_ENABLED !== true)
    throw new AppError('FORBIDDEN', { message: 'SEO checks are switched off (SEO_ENABLED).' });
  const on = opts.on ? parseInput(z.iso.date(), opts.on) : today();
  const provider = getSeoProvider();
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const keywords = await tx.select().from(seoKeywords).where(eq(seoKeywords.active, true));
    for (const k of keywords) {
      const { position } = await provider.checkRank(k.keyword, k.location);
      await tx
        .insert(seoRankSnapshots)
        .values({
          tenantId: ctx.tenantId,
          keywordId: k.id,
          capturedOn: on,
          position,
          source: provider.name
        })
        .onConflictDoUpdate({
          target: [
            seoRankSnapshots.tenantId,
            seoRankSnapshots.keywordId,
            seoRankSnapshots.capturedOn
          ],
          set: { position, source: provider.name }
        });
    }
    for (const directory of SEO_DIRECTORIES) {
      const { status } = await provider.checkCitation(directory, ctx.tenantId);
      await tx
        .insert(seoCitations)
        .values({ tenantId: ctx.tenantId, directory, status, checkedOn: on, source: provider.name })
        .onConflictDoUpdate({
          target: [seoCitations.tenantId, seoCitations.directory],
          set: { status, checkedOn: on, source: provider.name }
        });
    }
    await audit(tx, {
      action: 'seo.checks_run',
      entity: 'seo_checks',
      after: { keywords: keywords.length, directories: SEO_DIRECTORIES.length, on }
    });
    return { keywords: keywords.length, directories: SEO_DIRECTORIES.length, on };
  });
}

export type SeoReportSummary = {
  period: string;
  checklist: {
    total: number;
    done: number;
    inProgress: number;
    needsAttention: number;
    todo: number;
    notApplicable: number;
    percentDone: number;
  };
  ranks: {
    keyword: string;
    location: string;
    first: number | null;
    last: number | null;
    /** Places gained (positive) or lost (negative); null when either end is not in the top 100. */
    change: number | null;
  }[];
  improved: number;
  declined: number;
  citations: { listed: number; missing: number; inconsistent: number; total: number };
  highlights: string[];
  note: string;
};

export const SEO_REPORT_NOTE =
  'Rankings change often and are not guaranteed. Counts come from the checks run this month.';

const periodSchema = z.iso.date().refine((v) => v.endsWith('-01'), 'Use the first day of a month.');

/** Builds the summary from rows only. No model, no outside call. Exported for tests. */
export async function buildSeoSummary(tx: Tx, periodStart: string): Promise<SeoReportSummary> {
  const end = new Date(`${periodStart}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const endDate = end.toISOString().slice(0, 10);
  const items = await tx.select().from(seoChecklistItems);
  const count = (s: string) => items.filter((i) => i.status === s).length;
  const applicable = items.length - count('not_applicable');
  const checklist = {
    total: items.length,
    done: count('done'),
    inProgress: count('in_progress'),
    needsAttention: count('needs_attention'),
    todo: count('todo'),
    notApplicable: count('not_applicable'),
    percentDone: applicable === 0 ? 0 : Math.round((count('done') / applicable) * 100)
  };
  const keywords = await tx.select().from(seoKeywords).orderBy(asc(seoKeywords.keyword));
  const snaps = await tx
    .select()
    .from(seoRankSnapshots)
    .where(
      and(gte(seoRankSnapshots.capturedOn, periodStart), lt(seoRankSnapshots.capturedOn, endDate))
    )
    .orderBy(asc(seoRankSnapshots.capturedOn));
  const ranks: SeoReportSummary['ranks'] = [];
  for (const k of keywords) {
    const mine = snaps.filter((s) => s.keywordId === k.id);
    if (!mine.length) continue;
    const first = mine[0]!.position;
    const last = mine[mine.length - 1]!.position;
    ranks.push({
      keyword: k.keyword,
      location: k.location,
      first,
      last,
      change: first !== null && last !== null ? first - last : null
    });
  }
  const improved = ranks.filter((r) => (r.change ?? 0) > 0).length;
  const declined = ranks.filter((r) => (r.change ?? 0) < 0).length;
  const cites = await tx.select().from(seoCitations);
  const citations = {
    listed: cites.filter((c) => c.status === 'listed').length,
    missing: cites.filter((c) => c.status === 'missing').length,
    inconsistent: cites.filter((c) => c.status === 'inconsistent').length,
    total: cites.length
  };
  const highlights: string[] = [];
  if (checklist.total)
    highlights.push(`${checklist.done} of ${applicable} checklist items are done.`);
  if (checklist.needsAttention)
    highlights.push(`${checklist.needsAttention} checklist item(s) need attention.`);
  if (ranks.length) highlights.push(`${improved} keyword(s) moved up and ${declined} moved down.`);
  else highlights.push('No rank checks were run this month.');
  if (citations.total)
    highlights.push(
      `${citations.listed} of ${citations.total} directories list the business correctly.`
    );
  if (citations.inconsistent)
    highlights.push(`${citations.inconsistent} listing(s) have details that do not match.`);
  return {
    period: periodStart,
    checklist,
    ranks,
    improved,
    declined,
    citations,
    highlights,
    note: SEO_REPORT_NOTE
  };
}

/** Drafts the report for a month. A reviewed report is never overwritten. Sends nothing. */
export async function generateSeoReport(
  ctx: TenantContextInput,
  actor: Actor,
  periodStart: string,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  const period = parseInput(periodSchema, periodStart);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [existing] = await tx
      .select()
      .from(seoReports)
      .where(and(eq(seoReports.tenantId, ctx.tenantId), eq(seoReports.periodStart, period)))
      .limit(1);
    if (existing?.status === 'reviewed')
      throw new AppError('CONFLICT', { message: 'This report was reviewed and is locked.' });
    const summary = await buildSeoSummary(tx, period);
    const [row] = await tx
      .insert(seoReports)
      .values({ tenantId: ctx.tenantId, periodStart: period, summary })
      .onConflictDoUpdate({
        target: [seoReports.tenantId, seoReports.periodStart],
        set: { summary, generatedAt: new Date().toISOString() }
      })
      .returning();
    await audit(tx, {
      action: 'seo.report_generated',
      entity: 'seo_report',
      entityId: row!.id,
      after: { period }
    });
    return row!;
  });
}

/** An admin marks the report reviewed. This is the only status change; nothing is delivered. */
export async function reviewSeoReport(
  ctx: TenantContextInput,
  actor: Actor,
  reportId: string,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  parseInput(z.uuid(), reportId);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [row] = await tx
      .update(seoReports)
      .set({ status: 'reviewed', reviewedBy: actor.userId, reviewedAt: new Date().toISOString() })
      .where(and(eq(seoReports.id, reportId), eq(seoReports.tenantId, ctx.tenantId)))
      .returning();
    if (!row) throw new AppError('NOT_FOUND');
    await audit(tx, { action: 'seo.report_reviewed', entity: 'seo_report', entityId: reportId });
    return row;
  });
}

/** Everything the owner screen and the service API show. Read only. */
export async function getSeoOverview(ctx: TenantContextInput, opts: Opts = {}) {
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [checklist, keywords, citations, reports, snaps] = await Promise.all([
      tx.select().from(seoChecklistItems).orderBy(asc(seoChecklistItems.sortOrder)),
      tx
        .select()
        .from(seoKeywords)
        .where(eq(seoKeywords.active, true))
        .orderBy(asc(seoKeywords.keyword)),
      tx.select().from(seoCitations).orderBy(asc(seoCitations.directory)),
      tx.select().from(seoReports).orderBy(desc(seoReports.periodStart)).limit(12),
      tx.select().from(seoRankSnapshots).orderBy(desc(seoRankSnapshots.capturedOn)).limit(500)
    ]);
    const latestRank = new Map<string, (typeof snaps)[number]>();
    for (const s of snaps) if (!latestRank.has(s.keywordId)) latestRank.set(s.keywordId, s);
    return {
      checklist,
      keywords: keywords.map((k) => ({
        ...k,
        latest: latestRank.get(k.id)
          ? {
              capturedOn: latestRank.get(k.id)!.capturedOn,
              position: latestRank.get(k.id)!.position
            }
          : null
      })),
      citations,
      reports
    };
  });
}
