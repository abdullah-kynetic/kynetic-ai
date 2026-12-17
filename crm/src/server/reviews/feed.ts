import { eq, sql } from 'drizzle-orm';
import { ProviderError } from '../adapters/errors';
import { getWorkerDb, type Db, type Tx } from '../db/client';
import { reviewItems, reviewProfiles } from '../db/schema';
import { getEnv, type Env } from '../env';
import { emitEvent } from '../events';
import { registerWorker, scheduleRecurring } from '../jobs';
import { calendarDateInTimeZone } from '../metrics';
import { notify } from '../notifications';
import { listScheduledTenants } from '../schedules';
import { readTenantSecret, writeTenantSecret } from '../secrets';
import { withTenant } from '../tenancy';

// SPEC-2-08 Part B. Reads a client's Google reviews through the Business Profile API into
// `review_items`, and writes the day's count and average to `review_snapshots` for the trend.
// Nothing is posted, replied to or deleted on Google, and nothing is sent to customers. Ratings are
// stored only to show them as received: no code that decides whom to ask for a review reads them.
// Nothing runs in stub mode or while GBP_FEED_ENABLED is off. The Google adapter and the OAuth
// connect flow wait for API access (OQ-4), so even with the flag on no provider exists until then.

export type FeedReview = {
  externalId: string;
  rating: number | null;
  reviewerDisplayName: string | null;
  comment: string | null;
  publishedAt: Date;
};

export type FeedPage = {
  reviews: FeedReview[];
  nextPageToken: string | null;
  /** Google's own totals for the location, when the page carries them. */
  totalReviewCount?: number;
  averageRating?: number | null;
};

export interface ReviewFeedProvider {
  readonly id: 'google' | 'fake';
  /** One page of reviews. ProviderError code `unauthorized` (401) or `forbidden` (403) on access. */
  listReviews(i: {
    locationId: string;
    token: string;
    pageToken: string | null;
  }): Promise<FeedPage>;
}

export const GBP_SECRET_PROVIDER = 'gbp';
export const GBP_SECRET_NAME = 'conn';
/** Daily at 03:00 UTC (SPEC-2-08 section 6). */
export const REVIEWS_PULL_CRON = '0 3 * * *';
/** Stops a provider that never ends its pages from looping. 50 pages of 50 is 2,500 reviews. */
const MAX_PAGES = 50;
const SNAPSHOT_SOURCE = 'Google';

/** The review provider this process may call, or null (stub mode, or the flag off). */
export function resolveReviewFeedProvider(
  env: Pick<Env, 'PROVIDER_MODE' | 'GBP_FEED_ENABLED'> = getEnv(),
  make: () => ReviewFeedProvider | null = () => null
): ReviewFeedProvider | null {
  if (env.PROVIDER_MODE === 'stub') return null;
  if (!env.GBP_FEED_ENABLED) return null;
  return make();
}

/** In-memory Google for tests. No network. Records calls without the token. */
export class FakeReviewFeedProvider implements ReviewFeedProvider {
  readonly id = 'fake' as const;
  readonly reviews = new Map<string, FeedReview[]>();
  readonly calls: { locationId: string; pageToken: string | null; tokenMatched: boolean }[] = [];
  expectedToken: string | null = null;
  failWith: ProviderError | null = null;
  pageSize = 2;

  async listReviews(i: { locationId: string; token: string; pageToken: string | null }) {
    const tokenMatched = this.expectedToken === null || i.token === this.expectedToken;
    this.calls.push({ locationId: i.locationId, pageToken: i.pageToken, tokenMatched });
    if (this.failWith) throw this.failWith;
    if (!tokenMatched) throw new ProviderError('permanent', 'unauthorized', 'Invalid credentials');
    const all = this.reviews.get(i.locationId) ?? [];
    const start = i.pageToken ? Number(i.pageToken) : 0;
    const rated = all.filter((r) => r.rating !== null);
    return {
      reviews: all.slice(start, start + this.pageSize),
      nextPageToken: start + this.pageSize < all.length ? String(start + this.pageSize) : null,
      totalReviewCount: all.length,
      averageRating: rated.length
        ? rated.reduce((s, r) => s + (r.rating ?? 0), 0) / rated.length
        : null
    };
  }

  add(locationId: string, r: Partial<FeedReview> & Pick<FeedReview, 'rating'>) {
    const list = this.reviews.get(locationId) ?? [];
    list.push({
      externalId: r.externalId ?? `fake_review_${list.length + 1}`,
      reviewerDisplayName: r.reviewerDisplayName ?? null,
      comment: r.comment ?? null,
      publishedAt: r.publishedAt ?? new Date('2026-12-01T12:00:00Z'),
      ...r
    });
    this.reviews.set(locationId, list);
  }
}

/**
 * Stores a client's Business Profile connection. The OAuth callback (not built until OQ-4) is the
 * intended caller. Needs a worker-role connection because tenant_secrets is closed to the app.
 */
export async function saveGbpConnection(
  tenantId: string,
  input: { locationId: string; placeId?: string | null; token: string },
  opts: { db?: Db } = {}
): Promise<void> {
  await withTenant(
    { tenantId, role: 'system' },
    async (tx) => {
      const set = {
        gbpLocationId: input.locationId,
        googlePlaceId: input.placeId ?? null,
        connectionStatus: 'connected',
        lastError: null,
        updatedAt: new Date().toISOString()
      };
      await tx
        .insert(reviewProfiles)
        .values({ tenantId, ...set })
        .onConflictDoUpdate({ target: reviewProfiles.tenantId, set });
      await writeTenantSecret(
        tx,
        { tenantId, provider: GBP_SECRET_PROVIDER, name: GBP_SECRET_NAME },
        input.token
      );
    },
    { db: opts.db ?? getWorkerDb() }
  );
}

export type ReviewPullResult =
  | { status: 'synced'; added: number; total: number }
  | { status: 'skipped'; reason: 'no_provider' | 'not_connected' }
  | { status: 'needs_reauth' }
  | { status: 'denied' }
  | { status: 'error'; code: string };

type PullDeps = { provider: ReviewFeedProvider | null; db?: Db; now?: Date };

const safeError = (e: ProviderError) =>
  `${e.kind}:${e.code}`.replace(/[^a-z0-9:_-]/gi, '').slice(0, 60);

/**
 * Reads every page of a connected tenant's reviews. Idempotent by (tenant, source, external id):
 * a second pull adds nothing. A revoked sign-in (401) sets `needs_reauth` and tells staff once; access
 * not granted (403) sets `denied`. Neither throws, so the job does not loop. Transient errors rethrow.
 */
export async function pullReviews(tenantId: string, deps: PullDeps): Promise<ReviewPullResult> {
  if (!deps.provider) return { status: 'skipped', reason: 'no_provider' };
  const provider = deps.provider;
  const db = deps.db ?? getWorkerDb();
  const ctx = { tenantId, role: 'system' as const };
  const now = deps.now ?? new Date();

  const loaded = await withTenant(
    ctx,
    async (tx) => {
      const [profile] = await tx.select().from(reviewProfiles).limit(1);
      if (!profile || profile.connectionStatus !== 'connected' || !profile.gbpLocationId)
        return null;
      const token = await readTenantSecret(tx, {
        tenantId,
        provider: GBP_SECRET_PROVIDER,
        name: GBP_SECRET_NAME
      });
      return { locationId: profile.gbpLocationId, token };
    },
    { db }
  );
  if (!loaded) return { status: 'skipped', reason: 'not_connected' };

  const fail = (status: 'needs_reauth' | 'denied' | 'error', lastError: string) =>
    withTenant(
      ctx,
      async (tx) => {
        const moved = await tx
          .update(reviewProfiles)
          .set({
            connectionStatus: status === 'error' ? 'connected' : status,
            lastError,
            updatedAt: new Date().toISOString()
          })
          .where(eq(reviewProfiles.connectionStatus, 'connected'))
          .returning({ tenantId: reviewProfiles.tenantId });
        // Only the change away from connected tells staff, so a repeat never repeats the notice.
        if (moved.length && status === 'needs_reauth')
          await notify(tx, {
            type: 'action_needed',
            userId: null,
            title: 'Reconnect Google to keep review numbers current',
            body: 'Google stopped accepting the Business Profile sign-in, so new reviews are not being read.',
            link: '/dashboard/reviews'
          });
      },
      { db }
    );

  if (!loaded.token) {
    await fail('needs_reauth', 'missing_token');
    return { status: 'needs_reauth' };
  }

  const pages: FeedPage[] = [];
  try {
    let pageToken: string | null = null;
    for (let i = 0; i < MAX_PAGES; i++) {
      const page = await provider.listReviews({
        locationId: loaded.locationId,
        token: loaded.token,
        pageToken
      });
      pages.push(page);
      if (!page.nextPageToken || page.nextPageToken === pageToken) break;
      pageToken = page.nextPageToken;
    }
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.code === 'unauthorized') {
      await fail('needs_reauth', safeError(e));
      return { status: 'needs_reauth' };
    }
    if (e.code === 'forbidden') {
      await fail('denied', safeError(e));
      return { status: 'denied' };
    }
    if (e.kind === 'transient') throw e;
    await fail('error', safeError(e));
    return { status: 'error', code: safeError(e) };
  }

  const reviews = [
    ...new Map(pages.flatMap((p) => p.reviews).map((r) => [r.externalId, r])).values()
  ].filter((r) => r.externalId.trim().length > 0 && r.externalId.length <= 500);
  const summary = pages.find((p) => p.totalReviewCount !== undefined);

  return withTenant(
    ctx,
    async (tx) => {
      let added = 0;
      for (const r of reviews) {
        const rating =
          r.rating !== null && Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5
            ? r.rating
            : null;
        const inserted = await tx
          .insert(reviewItems)
          .values({
            tenantId,
            source: 'google',
            externalId: r.externalId,
            rating,
            reviewerDisplayName: r.reviewerDisplayName?.slice(0, 200) ?? null,
            comment: r.comment?.slice(0, 4000) ?? null,
            publishedAt: r.publishedAt.toISOString(),
            fetchedAt: now.toISOString()
          })
          .onConflictDoNothing()
          .returning({ id: reviewItems.id });
        added += inserted.length;
      }
      const totals = await tx.execute<{ n: number; avg: number | null }>(sql`
        select count(*)::int as n, round(avg(rating)::numeric, 2)::float8 as avg
        from review_items where tenant_id = app_tenant_id() and source = 'google'`);
      const own = Array.from(totals)[0];
      const count = summary?.totalReviewCount ?? Number(own?.n ?? 0);
      const average =
        summary?.averageRating !== undefined && summary.averageRating !== null
          ? Math.round(summary.averageRating * 100) / 100
          : (own?.avg ?? null);
      const tz = await tx.execute<{ timezone: string }>(
        sql`select timezone from tenants where id = app_tenant_id()`
      );
      const day = calendarDateInTimeZone(now, Array.from(tz)[0]?.timezone ?? 'UTC');
      await tx.execute(sql`
        insert into review_snapshots (tenant_id, source, captured_on, review_count, average_rating)
        values (app_tenant_id(), ${SNAPSHOT_SOURCE}, ${day}::date, ${count}, ${average})
        on conflict (tenant_id, source, captured_on)
        do update set review_count = excluded.review_count, average_rating = excluded.average_rating`);
      await tx
        .update(reviewProfiles)
        .set({ lastSyncedAt: now.toISOString(), lastError: null })
        .where(eq(reviewProfiles.tenantId, tenantId));
      await emitEvent(tx, {
        name: 'reviews.synced',
        tenantId,
        actor: { type: 'system' },
        payload: { added, total: count }
      });
      return { status: 'synced' as const, added, total: count };
    },
    { db }
  );
}

/** One daily sweep across operating tenants. A failing tenant never stops the rest. */
export async function runReviewsPullSweep(
  deps: PullDeps & { tenantIds?: string[] }
): Promise<{ pulled: number; failed: number }> {
  const out = { pulled: 0, failed: 0 };
  if (!deps.provider) return out;
  const db = deps.db ?? getWorkerDb();
  const tenantIds = deps.tenantIds ?? (await listScheduledTenants({ db })).map((t) => t.tenantId);
  for (const tenantId of tenantIds) {
    try {
      const r = await pullReviews(tenantId, { ...deps, db });
      if (r.status === 'synced') out.pulled++;
    } catch (e) {
      out.failed++;
      console.warn('reviews.pull failed', {
        tenantId,
        error: e instanceof ProviderError ? safeError(e) : 'unexpected'
      });
    }
  }
  return out;
}

export type ReviewItemRow = {
  id: string;
  source: string;
  rating: number | null;
  reviewerDisplayName: string | null;
  comment: string | null;
  publishedAt: string;
};

/**
 * Reviews for the Reviews page, newest first, exactly as received. SPEC-2-08-A6 and the FTC review
 * rule: there is deliberately no rating filter or sort, so no low review can be hidden or pushed down.
 */
export async function listReviewItems(
  tx: Tx,
  opts: { limit?: number } = {}
): Promise<ReviewItemRow[]> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const rows = await tx
    .select({
      id: reviewItems.id,
      source: reviewItems.source,
      rating: reviewItems.rating,
      reviewerDisplayName: reviewItems.reviewerDisplayName,
      comment: reviewItems.comment,
      publishedAt: reviewItems.publishedAt
    })
    .from(reviewItems)
    .orderBy(sql`${reviewItems.publishedAt} desc, ${reviewItems.id}`)
    .limit(limit);
  return rows;
}

export async function registerReviewsPullWorker(): Promise<void> {
  await registerWorker('reviews.pull', async () => {
    await runReviewsPullSweep({ provider: resolveReviewFeedProvider() });
  });
}

export async function scheduleReviewsPull(): Promise<void> {
  await scheduleRecurring('worker', 'reviews.pull', REVIEWS_PULL_CRON, {}, 'reviews-pull');
}
