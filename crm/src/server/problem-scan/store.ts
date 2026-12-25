import { and, desc, eq, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { problemScans } from '../db/schema';
import { AppError } from '../errors';
import { enqueue } from '../jobs';
import { withSystem } from '../tenancy/withSystem';
import { getEnv } from '../env';
import { passiveGet } from './passive';
import { withRank, type ScanCard } from './card';
import { rankMetro, type RankedBusiness, type ScoredBusiness, hardExclusion } from './score';
import { RANK_LIST_SIZE, TOP_SIZE } from './catalog';
import { runScan, type ScanDeps } from './run';
import type { Findings, ScanInput } from './types';

export type ScanRow = typeof problemScans.$inferSelect;

const isUuid = (v: string | null | undefined): v is string =>
  !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export function inputFromRow(row: ScanRow): ScanInput {
  const extra = row.input as Partial<ScanInput>;
  return {
    ...extra,
    name: row.businessName,
    website: row.websiteUrl,
    metro: row.metro,
    city: row.city,
    state: row.state,
    category: row.category,
    rating: row.rating,
    reviewCount: row.reviewCount,
    phoneLineType: row.phoneLineType as ScanInput['phoneLineType']
  };
}

/** Creates the scan row (status queued). Refuses FL, OK and AM-1 Roofing before anything is stored or read. */
export async function createScan(
  tx: Tx,
  input: ScanInput,
  opts: {
    source?: 'lead_row' | 'manual' | 'prospect';
    prospectId?: string | null;
    createdBy?: string | null;
  } = {}
): Promise<ScanRow> {
  const name = input.name.trim();
  const metro = input.metro.trim().toLowerCase();
  if (!name || !metro)
    throw new AppError('VALIDATION_FAILED', { message: 'Business name and metro are required.' });
  const hard = hardExclusion({ ...input, name });
  if (hard) throw new AppError('VALIDATION_FAILED', { message: hard });
  const {
    name: _n,
    website: _w,
    metro: _m,
    city: _c,
    state: _s,
    category: _cat,
    rating: _r,
    reviewCount: _rc,
    phoneLineType: _p,
    ...extra
  } = input;
  const [row] = await tx
    .insert(problemScans)
    .values({
      businessName: name,
      websiteUrl: input.website.trim(),
      metro,
      city: input.city?.trim() ?? '',
      state: (input.state ?? '').trim().toUpperCase(),
      category: input.category?.trim() ?? '',
      reviewCount: input.reviewCount,
      rating: input.rating,
      phoneLineType: input.phoneLineType,
      source: opts.source ?? 'manual',
      prospectId: isUuid(opts.prospectId) ? opts.prospectId : null,
      input: extra as Record<string, unknown>,
      createdBy: opts.createdBy ?? null
    })
    .returning();
  return row;
}

/** Same-metro review counts of businesses already entered, for the competitor comparison. */
export async function competitorPool(tx: Tx, metro: string, excludeId: string) {
  const rows = await tx
    .select({
      name: problemScans.businessName,
      reviewCount: problemScans.reviewCount,
      rating: problemScans.rating,
      city: problemScans.city
    })
    .from(problemScans)
    .where(and(eq(problemScans.metro, metro), sql`${problemScans.id} <> ${excludeId}`))
    .orderBy(desc(problemScans.createdAt))
    .limit(300);
  const seen = new Set<string>();
  const out: { name: string; reviewCount: number; rating: number | null; city: string }[] = [];
  for (const r of rows) {
    const k = r.name.toLowerCase();
    if (seen.has(k) || !r.reviewCount) continue;
    seen.add(k);
    out.push({ name: r.name, reviewCount: r.reviewCount, rating: r.rating, city: r.city });
  }
  return out;
}

/** Runs the scan (free passive reads) and saves signals, findings, scores and the problem card. */
export async function executeScan(
  tx: Tx,
  id: string,
  deps: Omit<ScanDeps, 'competitorPool'>
): Promise<ScanRow> {
  const row = await getScan(tx, id);
  if (!row) throw new AppError('NOT_FOUND');
  await tx
    .update(problemScans)
    .set({ status: 'running', error: null, updatedAt: new Date().toISOString() })
    .where(eq(problemScans.id, id));
  try {
    const pool = await competitorPool(tx, row.metro, id);
    const out = await runScan(id, inputFromRow(row), { ...deps, competitorPool: pool });
    const [saved] = await tx
      .update(problemScans)
      .set({
        status: 'done',
        signals: out.signals as unknown as Record<string, unknown>,
        findings: out.findings as unknown as Record<string, unknown>,
        fitPassed: out.fitPassed,
        fitReasons: out.fitReasons,
        fitScore: out.fitScore,
        sizeSignals: out.sizeSignals,
        mainProblem: out.card.primary?.id ?? null,
        secondProblem: out.card.second?.id ?? null,
        businessScore: out.card.businessScore,
        card: out.card as unknown as Record<string, unknown>,
        scannedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      })
      .where(eq(problemScans.id, id))
      .returning();
    return saved;
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 500) : 'scan failed';
    await tx
      .update(problemScans)
      .set({ status: 'failed', error: message, updatedAt: new Date().toISOString() })
      .where(eq(problemScans.id, id));
    throw e;
  }
}

export async function getScan(tx: Tx, id: string): Promise<ScanRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await tx.select().from(problemScans).where(eq(problemScans.id, id)).limit(1);
  return row ?? null;
}

export async function latestForProspect(tx: Tx, prospectId: string): Promise<ScanRow | null> {
  if (!isUuid(prospectId)) return null;
  const [row] = await tx
    .select()
    .from(problemScans)
    .where(and(eq(problemScans.prospectId, prospectId), eq(problemScans.status, 'done')))
    .orderBy(desc(problemScans.createdAt))
    .limit(1);
  return row ?? null;
}

export async function listScans(tx: Tx, metro?: string, limit = 200): Promise<ScanRow[]> {
  return tx
    .select()
    .from(problemScans)
    .where(metro ? eq(problemScans.metro, metro.toLowerCase()) : undefined)
    .orderBy(desc(problemScans.createdAt))
    .limit(limit);
}

export type MetroRanking = {
  metro: string;
  /** Ranks 1 to 30. */
  top30: RankedBusiness[];
  /** Ranks 1 to 5 (batch 1). */
  top5: RankedBusiness[];
  /** Everything not ranked (failed the fit gate, or no provable problem yet). */
  unranked: RankedBusiness[];
  cards: Record<string, ScanCard>;
};

/** Ranks the latest finished scan of each business in one metro. */
export function rankScans(rows: ScanRow[], metro: string): MetroRanking {
  const latest = new Map<string, ScanRow>();
  for (const r of rows.toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : -1))) {
    if (r.status !== 'done' || r.metro !== metro.toLowerCase()) continue;
    const key = r.businessName.toLowerCase();
    if (!latest.has(key)) latest.set(key, r);
  }
  const entries: ScoredBusiness[] = [...latest.values()].map((r) => ({
    id: r.id,
    name: r.businessName,
    fitPassed: r.fitPassed,
    fitScore: r.fitScore,
    findings: r.findings as unknown as Findings,
    sizeSignals: r.sizeSignals as Record<string, number>
  }));
  const ranked = rankMetro(entries);
  const cards: Record<string, ScanCard> = {};
  for (const r of latest.values())
    cards[r.id] = withRank(
      r.card as unknown as ScanCard,
      ranked.find((x) => x.id === r.id)
    );
  return {
    metro,
    top30: ranked.filter((r) => r.rank !== null && r.rank <= RANK_LIST_SIZE),
    top5: ranked.filter((r) => r.rank !== null && r.rank <= TOP_SIZE),
    unranked: ranked.filter((r) => r.rank === null),
    cards
  };
}

/** The saved card for a scan, with its current metro rank. */
export async function cardWithRank(
  tx: Tx,
  id: string
): Promise<{ row: ScanRow; card: ScanCard } | null> {
  const row = await getScan(tx, id);
  if (!row || row.status !== 'done') return null;
  const ranking = rankScans(await listScans(tx, row.metro, 500), row.metro);
  return { row, card: ranking.cards[row.id] ?? (row.card as unknown as ScanCard) };
}

export const SCAN_QUEUE = 'problemscan.run';
/** A whole metro is about 60 businesses; this is the most one paste can queue. */
export const QUEUE_LIMIT = 60;

/** Queues a stored scan for the worker. One job per scan id, so a double click never doubles the reads. */
export async function enqueueScan(tx: Tx, scanId: string): Promise<void> {
  await enqueue(SCAN_QUEUE, { scanId }, { tx, singletonKey: scanId });
}

export type QueueProgress = {
  total: number;
  queued: number;
  running: number;
  done: number;
  failed: number;
  pending: boolean;
};

/** Counts for the progress bar. Only rows created in the last `sinceHours` count as the current batch. */
export function progressOf(
  rows: Pick<ScanRow, 'status' | 'createdAt'>[],
  sinceHours = 6
): QueueProgress {
  const cutoff = Date.now() - sinceHours * 3600_000;
  const recent = rows.filter((r) => new Date(r.createdAt).getTime() >= cutoff);
  const n = (s: ScanRow['status']) => recent.filter((r) => r.status === s).length;
  const queued = n('queued');
  const running = n('running');
  return {
    total: recent.length,
    queued,
    running,
    done: n('done'),
    failed: n('failed'),
    pending: queued + running > 0
  };
}

/**
 * The `problemscan.run` job. Free passive reads only. A flag-off or missing row is left alone. On the
 * last try the row is marked failed (executeScan does that on every failure) and the error goes on.
 */
export async function runQueuedScan(
  data: { scanId: string },
  opts: { deps?: Omit<ScanDeps, 'competitorPool'>; db?: Parameters<typeof withSystem>[1] } = {}
): Promise<void> {
  if (!opts.deps && !getEnv().PROBLEM_SCAN_ENABLED) return;
  const deps = opts.deps ?? {
    fetcher: passiveGet,
    pageSpeedKey: getEnv().GOOGLE_PAGESPEED_API_KEY
  };
  const row = await withSystem((tx) => getScan(tx, data.scanId), opts.db);
  if (!row || row.status === 'done') return;
  // executeScan stores failed in the same transaction it throws from, which rolls back; mark it after.
  try {
    await withSystem((tx) => executeScan(tx, data.scanId, deps), opts.db);
  } catch (e) {
    const message = e instanceof Error ? e.message.slice(0, 500) : 'scan failed';
    await withSystem(
      (tx) =>
        tx
          .update(problemScans)
          .set({ status: 'failed', error: message, updatedAt: new Date().toISOString() })
          .where(eq(problemScans.id, data.scanId)),
      opts.db
    );
    throw e;
  }
}
