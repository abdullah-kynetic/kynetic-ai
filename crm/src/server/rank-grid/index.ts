// SPEC-SEO addendum: local rank grid and Google Business Profile (GBP) checklist for one client. A Kynetic
// admin records runs and checklist work; the owner reads them. Same permission rule as the SEO module.
// Behind RANK_GRID_ENABLED (off by default). This module never contacts a person: it imports nothing from
// messaging, outbound, email, sms or voice code (tested). Paid lookups need a second flag, live provider mode,
// credentials and a per-client budget, and the budget is checked before the first paid call.
import { and, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  getPaidRankGridProvider,
  getRankGridProvider,
  paidProviderBlocker,
  type RankGridProvider
} from '../adapters/rank-grid';
import { audit } from '../audit';
import type { Actor } from '../auth/permissions';
import type { Db, Tx } from '../db/client';
import {
  gbpChecklistItems,
  rankGridPoints,
  rankGridRuns,
  rankGridSettings,
  users
} from '../db/schema';
import { getEnv } from '../env';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput } from '../validation';
import {
  MAX_RADIUS_MILES,
  MIN_RADIUS_MILES,
  generateGrid,
  isValidPointCount,
  type GridPoint
} from './grid';
import { describeImportedGeometry, parseGridImport, RankGridImportError } from './import';
import { computeRankGridStats, type PointStatus, type RankGridStats } from './stats';

type Opts = { db?: Db; tx?: Tx };
const run = <T>(ctx: TenantContextInput, opts: Opts, fn: (tx: Tx) => Promise<T>) =>
  opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });

/** Same rule as the SEO module: only an authenticated Kynetic admin acting in the tenant may write. */
function requireAdmin(ctx: TenantContextInput, actor: Actor) {
  if (
    actor.kyneticRole !== 'admin' ||
    actor.userId !== ctx.userId ||
    ctx.role !== 'admin' ||
    ctx.readOnly
  )
    throw new AppError('FORBIDDEN');
}

export const rankGridEnabled = () => getEnv().RANK_GRID_ENABLED === true;
function requireFlag() {
  if (!rankGridEnabled())
    throw new AppError('FORBIDDEN', {
      message: 'The rank grid is switched off (RANK_GRID_ENABLED).'
    });
}

const today = () => new Date().toISOString().slice(0, 10);
const dateSchema = z.iso.date().refine((d) => d <= today(), 'The date cannot be in the future.');
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const nextMonthStart = (d: string) => {
  const e = new Date(`${monthStart(d)}T00:00:00Z`);
  e.setUTCMonth(e.getUTCMonth() + 1);
  return e.toISOString().slice(0, 10);
};

// ---- GBP checklist -------------------------------------------------------------------------------------

/** Items from the Sterling Sky GBP checklist. Fixed list so audits compare like with like. */
export const GBP_CHECKLIST_TEMPLATE = [
  {
    key: 'gbp_service_page',
    title:
      'The profile links to the most relevant service page for its top searches, not always the home page'
  },
  {
    key: 'gbp_services',
    title: 'The services section is filled out with the main services, not stuffed'
  },
  { key: 'gbp_category', title: 'The primary category is the right one' },
  {
    key: 'gbp_hours',
    title:
      'Hours are accurate. List 24/7 only if someone answers after hours (for example the AI receptionist or an answering service)'
  },
  { key: 'gbp_reviews_steady', title: 'New reviews come in steadily, not just a high total' },
  { key: 'gbp_review_ask', title: 'Every customer is asked for a review, with no gating' },
  {
    key: 'gbp_nap',
    title:
      'Name, address and phone match the real business. No keywords added to the business name and no fake address (both break Google rules)'
  }
] as const;

export const GBP_STATUSES = ['todo', 'doing', 'done', 'n/a'] as const;
const gbpStatusSchema = z.enum(GBP_STATUSES);
const gbpNoteSchema = z.string().max(2000);

/** Creates the seven GBP items once. A later call adds nothing and keeps edits. Admin only. */
export async function ensureGbpChecklist(
  ctx: TenantContextInput,
  actor: Actor,
  opts: Opts = {}
): Promise<{ created: number }> {
  requireAdmin(ctx, actor);
  requireFlag();
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const rows = await tx
      .insert(gbpChecklistItems)
      .values(
        GBP_CHECKLIST_TEMPLATE.map((t, i) => ({
          tenantId: ctx.tenantId,
          itemKey: t.key,
          title: t.title,
          sortOrder: (i + 1) * 10
        }))
      )
      .onConflictDoNothing()
      .returning({ id: gbpChecklistItems.id });
    if (rows.length)
      await audit(tx, {
        action: 'rank_grid.gbp_checklist_created',
        entity: 'gbp_checklist',
        after: { created: rows.length }
      });
    return { created: rows.length };
  });
}

/**
 * Sets an item's status and note. Anything other than todo records who checked it and when; going back to
 * todo clears both.
 */
export async function setGbpItem(
  ctx: TenantContextInput,
  actor: Actor,
  id: string,
  input: { status: (typeof GBP_STATUSES)[number]; note?: string },
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  requireFlag();
  parseInput(z.uuid(), id);
  const status = parseInput(gbpStatusSchema, input.status);
  const note = input.note === undefined ? undefined : parseInput(gbpNoteSchema, input.note);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [before] = await tx
      .select()
      .from(gbpChecklistItems)
      .where(and(eq(gbpChecklistItems.id, id), eq(gbpChecklistItems.tenantId, ctx.tenantId)))
      .limit(1);
    if (!before) throw new AppError('NOT_FOUND');
    const now = new Date().toISOString();
    // The admin can read their own user row; the client cannot, so the name is kept on the item.
    const [me] = await tx
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, actor.userId))
      .limit(1);
    const [row] = await tx
      .update(gbpChecklistItems)
      .set({
        status,
        ...(note === undefined ? {} : { note }),
        checkedBy: status === 'todo' ? null : actor.userId,
        checkedByName: status === 'todo' ? '' : (me?.name?.trim() || 'Kynetic').slice(0, 120),
        checkedAt: status === 'todo' ? null : now,
        updatedAt: now
      })
      .where(eq(gbpChecklistItems.id, id))
      .returning();
    await audit(tx, {
      action: 'rank_grid.gbp_item_status',
      entity: 'gbp_checklist_item',
      entityId: id,
      before: { status: before.status },
      after: { status }
    });
    return row!;
  });
}

// ---- Budget --------------------------------------------------------------------------------------------

const budgetSchema = z.strictObject({
  paidEnabled: z.boolean(),
  maxLookupsPerRun: z.number().int().min(0).max(1000),
  maxLookupsPerMonth: z.number().int().min(0).max(100000)
});

/** Sets the client's paid lookup budget. Everything starts at off and zero. Admin only. */
export async function setRankGridBudget(
  ctx: TenantContextInput,
  actor: Actor,
  input: z.input<typeof budgetSchema>,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  requireFlag();
  const v = parseInput(budgetSchema, input);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const set = {
      paidEnabled: v.paidEnabled,
      maxLookupsPerRun: v.maxLookupsPerRun,
      maxLookupsPerMonth: v.maxLookupsPerMonth,
      updatedBy: actor.userId,
      updatedAt: new Date().toISOString()
    };
    const [row] = await tx
      .insert(rankGridSettings)
      .values({ tenantId: ctx.tenantId, ...set })
      .onConflictDoUpdate({ target: [rankGridSettings.tenantId], set })
      .returning();
    await audit(tx, { action: 'rank_grid.budget_set', entity: 'rank_grid_settings', after: v });
    return row!;
  });
}

async function monthLookups(tx: Tx, tenantId: string, on: string): Promise<number> {
  const [r] = await tx
    .select({ n: sql<number>`coalesce(sum(${rankGridRuns.paidLookups}), 0)::int` })
    .from(rankGridRuns)
    .where(
      and(
        eq(rankGridRuns.tenantId, tenantId),
        gte(rankGridRuns.ranOn, monthStart(on)),
        lt(rankGridRuns.ranOn, nextMonthStart(on))
      )
    );
  return r?.n ?? 0;
}

// ---- Runs ----------------------------------------------------------------------------------------------

const centerSchema = z.strictObject({
  lat: z.number().min(-85).max(85),
  lng: z.number().min(-180).max(180)
});
const gridInputSchema = z.strictObject({
  keyword: z.string().trim().min(1).max(120),
  businessName: z.string().trim().max(160).default(''),
  placeId: z.string().trim().max(200).optional(),
  shape: z.enum(['hex', 'square']).default('hex'),
  pointCount: z.number().int(),
  radiusMiles: z.number().min(MIN_RADIUS_MILES).max(MAX_RADIUS_MILES),
  center: centerSchema,
  depth: z.number().int().min(1).max(100).default(20),
  note: z.string().max(500).default(''),
  ranOn: dateSchema.optional()
});
export type RankGridRunInput = z.input<typeof gridInputSchema>;

function parseGridInput(input: RankGridRunInput) {
  const v = parseInput(gridInputSchema, input);
  if (!isValidPointCount(v.shape, v.pointCount))
    throw new AppError('VALIDATION_FAILED', {
      message: `A ${v.shape} grid cannot have ${v.pointCount} points.`
    });
  return v;
}

type NewPoint = {
  index: number;
  lat: number;
  lng: number;
  status: PointStatus;
  rank: number | null;
};

async function insertRun(
  tx: Tx,
  ctx: TenantContextInput,
  actor: Actor,
  v: {
    keyword: string;
    businessName: string;
    shape: 'hex' | 'square' | 'custom';
    pointCount: number;
    radiusMiles: number;
    center: { lat: number; lng: number };
    depth: number;
    ranOn: string;
    source: 'sample' | 'import' | 'paid';
    provider: string;
    paidLookups: number;
    note: string;
  }
) {
  const [row] = await tx
    .insert(rankGridRuns)
    .values({
      tenantId: ctx.tenantId,
      keyword: v.keyword,
      businessName: v.businessName,
      gridShape: v.shape,
      pointCount: v.pointCount,
      radiusMiles: v.radiusMiles.toFixed(2),
      centerLat: v.center.lat,
      centerLng: v.center.lng,
      depth: v.depth,
      ranOn: v.ranOn,
      source: v.source,
      provider: v.provider,
      isSample: v.source === 'sample',
      paidLookups: v.paidLookups,
      note: v.note,
      createdBy: actor.userId
    })
    .returning();
  return row!;
}

async function insertPoints(tx: Tx, ctx: TenantContextInput, runId: string, points: NewPoint[]) {
  if (!points.length) return;
  await tx.insert(rankGridPoints).values(
    points.map((p) => ({
      tenantId: ctx.tenantId,
      runId,
      pointIndex: p.index,
      lat: p.lat,
      lng: p.lng,
      status: p.status,
      rank: p.rank
    }))
  );
}

const toNewPoints = (grid: GridPoint[], ranks: (number | null)[]): NewPoint[] =>
  grid.map((g, i) => ({
    index: g.index,
    lat: g.lat,
    lng: g.lng,
    rank: ranks[i] ?? null,
    status: ranks[i] == null ? 'not_found' : 'ranked'
  }));

/**
 * Makes a run of deterministic SAMPLE numbers. No network. The run is stored with source "sample" and the
 * screen labels it sample data. These are not real measurements.
 */
export async function createSampleRankGridRun(
  ctx: TenantContextInput,
  actor: Actor,
  input: RankGridRunInput,
  opts: Opts & { provider?: RankGridProvider } = {}
) {
  requireAdmin(ctx, actor);
  requireFlag();
  const v = parseGridInput(input);
  const provider = opts.provider ?? getRankGridProvider();
  if (provider.paid)
    throw new AppError('FORBIDDEN', { message: 'Sample runs cannot use a paid provider.' });
  const grid = generateGrid(v);
  const ranks: (number | null)[] = [];
  for (const g of grid)
    ranks.push(
      (
        await provider.checkPoint({
          keyword: v.keyword.toLowerCase(),
          businessName: v.businessName,
          point: { lat: g.lat, lng: g.lng },
          center: v.center,
          depth: v.depth
        })
      ).rank
    );
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const row = await insertRun(tx, ctx, actor, {
      ...v,
      ranOn: v.ranOn ?? today(),
      source: 'sample',
      provider: provider.name,
      paidLookups: 0
    });
    await insertPoints(tx, ctx, row.id, toNewPoints(grid, ranks));
    await audit(tx, {
      action: 'rank_grid.run_created',
      entity: 'rank_grid_run',
      entityId: row.id,
      after: { source: 'sample', points: grid.length }
    });
    return row;
  });
}

const importInputSchema = z.strictObject({
  text: z.string().min(1),
  format: z.enum(['csv', 'json']).optional(),
  lane: z.string().max(200).optional(),
  keyword: z.string().trim().min(1).max(120).optional(),
  businessName: z.string().trim().max(160).optional(),
  ranOn: dateSchema.optional(),
  /** Marks the file as made-up data. Also assumed when the business name says SAMPLE DATA. */
  isSample: z.boolean().default(false),
  note: z.string().max(500).default('')
});

/** Stores a result file a person produced elsewhere (CSV or JSON, or a legends-geogrid export). */
export async function importRankGridRun(
  ctx: TenantContextInput,
  actor: Actor,
  input: z.input<typeof importInputSchema>,
  opts: Opts = {}
) {
  requireAdmin(ctx, actor);
  requireFlag();
  const v = parseInput(importInputSchema, input);
  let parsed;
  try {
    parsed = parseGridImport(v.text, { format: v.format, lane: v.lane });
  } catch (e) {
    if (e instanceof RankGridImportError)
      throw new AppError('VALIDATION_FAILED', { message: e.message });
    throw e;
  }
  const keyword = (v.keyword ?? parsed.keyword)?.trim();
  if (!keyword)
    throw new AppError('VALIDATION_FAILED', {
      message: 'Add a keyword: the file does not name one.'
    });
  const geo = describeImportedGeometry(parsed);
  const businessName = v.businessName ?? parsed.businessName ?? '';
  // A file that says it is sample data is stored as sample data, so the screen labels it and it is never
  // mistaken for a measurement.
  const sample = v.isSample || /sample data/i.test(businessName);
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const row = await insertRun(tx, ctx, actor, {
      keyword: keyword.toLowerCase(),
      businessName,
      shape: 'custom',
      pointCount: parsed.points.length,
      radiusMiles: geo.radiusMiles,
      center: geo.center,
      depth: parsed.depth ?? 20,
      ranOn: v.ranOn ?? today(),
      source: sample ? 'sample' : 'import',
      provider: 'file import',
      paidLookups: 0,
      note: v.note
    });
    await insertPoints(
      tx,
      ctx,
      row.id,
      parsed.points.map((p, i) => ({ index: i, ...p }))
    );
    await audit(tx, {
      action: 'rank_grid.run_created',
      entity: 'rank_grid_run',
      entityId: row.id,
      after: { source: sample ? 'sample' : 'import', points: parsed.points.length }
    });
    return row;
  });
}

/**
 * Paid run. Every gate is checked before the first lookup: the env flags and credentials, the client's
 * paid-enabled setting, the per-run limit and the month limit. If the run would pass a limit, nothing is
 * called and nothing is stored. The lookups are reserved on the run row first so two runs cannot share the
 * same budget. A provider error part-way stops the run and keeps what was already paid for.
 */
export async function runPaidRankGrid(
  ctx: TenantContextInput,
  actor: Actor,
  input: RankGridRunInput,
  opts: Opts & { provider?: RankGridProvider } = {}
) {
  requireAdmin(ctx, actor);
  requireFlag();
  const blocker = paidProviderBlocker();
  if (blocker) throw new AppError('FORBIDDEN', { message: blocker });
  const v = parseGridInput(input);
  const on = v.ranOn ?? today();
  const grid = generateGrid(v);
  const need = grid.length;
  const reserved = await run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const [settings] = await tx
      .select()
      .from(rankGridSettings)
      .where(eq(rankGridSettings.tenantId, ctx.tenantId))
      .for('update')
      .limit(1);
    if (!settings?.paidEnabled)
      throw new AppError('FORBIDDEN', { message: 'Paid rank lookups are off for this client.' });
    if (need > settings.maxLookupsPerRun)
      throw new AppError('CONFLICT', {
        message: `This run needs ${need} lookups; the limit per run is ${settings.maxLookupsPerRun}. Nothing was run.`
      });
    const used = await monthLookups(tx, ctx.tenantId, on);
    if (used + need > settings.maxLookupsPerMonth)
      throw new AppError('CONFLICT', {
        message: `This run needs ${need} lookups; ${used} of ${settings.maxLookupsPerMonth} are used this month. Nothing was run.`
      });
    const row = await insertRun(tx, ctx, actor, {
      ...v,
      ranOn: on,
      source: 'paid',
      provider: 'dataforseo',
      paidLookups: need
    });
    await audit(tx, {
      action: 'rank_grid.paid_run_reserved',
      entity: 'rank_grid_run',
      entityId: row.id,
      after: { reserved: need }
    });
    return row;
  });
  const provider = opts.provider ?? getPaidRankGridProvider();
  const points: NewPoint[] = [];
  let made = 0;
  let stoppedBy: string | null = null;
  for (const g of grid) {
    if (stoppedBy) {
      points.push({ index: g.index, lat: g.lat, lng: g.lng, status: 'incomplete', rank: null });
      continue;
    }
    try {
      made += 1;
      const { rank } = await provider.checkPoint({
        keyword: v.keyword.toLowerCase(),
        businessName: v.businessName,
        placeId: v.placeId,
        point: { lat: g.lat, lng: g.lng },
        center: v.center,
        depth: v.depth
      });
      points.push({
        index: g.index,
        lat: g.lat,
        lng: g.lng,
        status: rank == null ? 'not_found' : 'ranked',
        rank
      });
    } catch {
      stoppedBy = `Stopped at point ${g.index + 1} of ${need}: the provider returned an error.`;
      points.push({ index: g.index, lat: g.lat, lng: g.lng, status: 'incomplete', rank: null });
    }
  }
  return run(ctx, opts, async (tx) => {
    await insertPoints(tx, ctx, reserved.id, points);
    const [row] = await tx
      .update(rankGridRuns)
      .set({ paidLookups: made, note: stoppedBy ?? v.note })
      .where(eq(rankGridRuns.id, reserved.id))
      .returning();
    await audit(tx, {
      action: 'rank_grid.run_created',
      entity: 'rank_grid_run',
      entityId: reserved.id,
      after: { source: 'paid', points: need, lookups: made }
    });
    return row!;
  });
}

// ---- Reads ---------------------------------------------------------------------------------------------

export type RankGridRunSummary = typeof rankGridRuns.$inferSelect & { stats: RankGridStats };

/** Everything the SEO screen shows for the grid and the GBP checklist. Read only. */
export async function getRankGridOverview(
  ctx: TenantContextInput,
  query: { runId?: string } = {},
  opts: Opts = {}
) {
  if (!rankGridEnabled()) return { enabled: false as const };
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'seo', { tx });
    const runs = await tx
      .select()
      .from(rankGridRuns)
      .orderBy(desc(rankGridRuns.ranOn), desc(rankGridRuns.createdAt))
      .limit(50);
    const counts = await tx
      .select({
        runId: rankGridPoints.runId,
        status: rankGridPoints.status,
        rank: rankGridPoints.rank,
        n: sql<number>`count(*)::int`
      })
      .from(rankGridPoints)
      .groupBy(rankGridPoints.runId, rankGridPoints.status, rankGridPoints.rank);
    const summaries: RankGridRunSummary[] = runs.map((r) => {
      const pts = counts
        .filter((c) => c.runId === r.id)
        .flatMap((c) =>
          Array.from({ length: c.n }, () => ({ rank: c.rank, status: c.status as PointStatus }))
        );
      return { ...r, stats: computeRankGridStats(pts) };
    });
    const wanted = query.runId ? parseInput(z.uuid(), query.runId) : undefined;
    const selected = (wanted ? summaries.find((r) => r.id === wanted) : summaries[0]) ?? null;
    const points = selected
      ? await tx
          .select()
          .from(rankGridPoints)
          .where(eq(rankGridPoints.runId, selected.id))
          .orderBy(rankGridPoints.pointIndex)
      : [];
    const isAdmin = ctx.role === 'admin';
    const [settings] = isAdmin
      ? await tx
          .select()
          .from(rankGridSettings)
          .where(eq(rankGridSettings.tenantId, ctx.tenantId))
          .limit(1)
      : [];
    const gbp = await tx.select().from(gbpChecklistItems).orderBy(gbpChecklistItems.sortOrder);
    return {
      enabled: true as const,
      runs: summaries,
      selected,
      points,
      budget: isAdmin
        ? {
            paidEnabled: settings?.paidEnabled ?? false,
            maxLookupsPerRun: settings?.maxLookupsPerRun ?? 0,
            maxLookupsPerMonth: settings?.maxLookupsPerMonth ?? 0,
            usedThisMonth: await monthLookups(tx, ctx.tenantId, today()),
            paidProviderBlocker: paidProviderBlocker()
          }
        : null,
      gbp
    };
  });
}
