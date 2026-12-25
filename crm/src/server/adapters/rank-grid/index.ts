// SPEC-SEO addendum: where a rank at one map point comes from. Three sources:
//   stub    deterministic sample numbers, no network. The default. Always labelled "sample data" in the UI.
//   import  a file a person made elsewhere (see ../../rank-grid/import.ts). Needs no provider at all.
//   paid    DataForSEO Google Maps lookups. Off by default, needs RANK_GRID_PAID_PROVIDER_ENABLED, PROVIDER_MODE=live,
//           credentials and a per-client budget. Nothing in this repo signs up for or calls it in tests.
import { getEnv } from '../../env';
import { AppError } from '../../errors';
import { distanceMiles, type LatLng } from '../../rank-grid/grid';

export type RankLookup = {
  keyword: string;
  businessName: string;
  /** Google place id, when known. Preferred over the name for matching. */
  placeId?: string;
  point: LatLng;
  center: LatLng;
  depth: number;
};

export interface RankGridProvider {
  readonly name: string;
  readonly paid: boolean;
  /** Rank 1..depth, or null when the business is not in the checked depth at this point. */
  checkPoint(input: RankLookup): Promise<{ rank: number | null }>;
}

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return h;
}

/**
 * Sample data. Rank gets worse with distance from the business, plus a fixed pseudo-random wobble, so a
 * sample map looks like a plausible one. It measures nothing real.
 */
export class StubRankGridProvider implements RankGridProvider {
  readonly name = 'stub';
  readonly paid = false;
  async checkPoint(input: RankLookup) {
    const miles = distanceMiles(input.center, input.point);
    const h = hash(
      `grid|${input.keyword}|${input.businessName}|${input.point.lat.toFixed(5)}|${input.point.lng.toFixed(5)}`
    );
    const wobble = (h % 1000) / 1000;
    const rank = Math.round(1 + miles * 2.2 + wobble * 5);
    return { rank: rank > input.depth ? null : rank };
  }
}

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

const norm = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * DataForSEO Google Maps live lookup, one request per point. Written from the public API shape and NOT yet
 * run against the real service (no account exists). Tests use a fake fetch. Open item in docs/rank-grid.
 */
export class DataForSeoRankGridProvider implements RankGridProvider {
  readonly name = 'dataforseo';
  readonly paid = true;
  constructor(
    private readonly creds: { login: string; password: string },
    private readonly fetchImpl: FetchLike
  ) {}
  async checkPoint(input: RankLookup) {
    const auth = Buffer.from(`${this.creds.login}:${this.creds.password}`).toString('base64');
    const res = await this.fetchImpl(
      'https://api.dataforseo.com/v3/serp/google/maps/live/advanced',
      {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([
          {
            keyword: input.keyword,
            location_coordinate: `${input.point.lat},${input.point.lng},15z`,
            language_code: 'en',
            depth: input.depth,
            search_this_area: false
          }
        ])
      }
    );
    if (!res.ok)
      throw new AppError('PROVIDER_ERROR', { message: `Rank provider answered ${res.status}.` });
    const body = (await res.json()) as {
      tasks?: { status_code?: number; result?: { items?: Record<string, unknown>[] }[] }[];
    };
    const task = body.tasks?.[0];
    if (!task || task.status_code !== 20000)
      throw new AppError('PROVIDER_ERROR', {
        message: 'Rank provider returned an error for this point.'
      });
    const items = task.result?.[0]?.items ?? [];
    const want = norm(input.businessName);
    for (const item of items) {
      const rank = item.rank_group;
      if (typeof rank !== 'number' || rank < 1) continue;
      const sameId = input.placeId && item.place_id === input.placeId;
      const title = typeof item.title === 'string' ? norm(item.title) : '';
      if (
        sameId ||
        (want && title && (title === want || title.includes(want) || want.includes(title)))
      )
        return { rank };
    }
    return { rank: null };
  }
}

/** Why a paid provider cannot run now, or null when it can. Checked before any budget or network step. */
export function paidProviderBlocker(): string | null {
  const env = getEnv();
  if (env.RANK_GRID_PAID_PROVIDER_ENABLED !== true)
    return 'The paid rank provider is switched off (RANK_GRID_PAID_PROVIDER_ENABLED).';
  if (env.PROVIDER_MODE !== 'live') return 'The paid rank provider needs PROVIDER_MODE=live.';
  if (!env.RANK_GRID_DATAFORSEO_LOGIN || !env.RANK_GRID_DATAFORSEO_PASSWORD)
    return 'The paid rank provider has no credentials set.';
  return null;
}

/** The stub in stub mode. Live mode has no free provider, so asking for one fails closed. */
export function getRankGridProvider(): RankGridProvider {
  if (getEnv().PROVIDER_MODE === 'stub') return new StubRankGridProvider();
  throw new AppError('PROVIDER_ERROR', {
    message: 'No live free rank provider exists. Import a file, or set PROVIDER_MODE=stub.'
  });
}

/** Builds the paid provider, or throws before anything is created when it is not allowed. */
export function getPaidRankGridProvider(fetchImpl?: FetchLike): RankGridProvider {
  const blocker = paidProviderBlocker();
  if (blocker) throw new AppError('FORBIDDEN', { message: blocker });
  const env = getEnv();
  return new DataForSeoRankGridProvider(
    { login: env.RANK_GRID_DATAFORSEO_LOGIN!, password: env.RANK_GRID_DATAFORSEO_PASSWORD! },
    fetchImpl ?? ((url, init) => fetch(url, init))
  );
}
