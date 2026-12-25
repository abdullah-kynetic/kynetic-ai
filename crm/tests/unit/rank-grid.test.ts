import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DataForSeoRankGridProvider,
  getPaidRankGridProvider,
  getRankGridProvider,
  paidProviderBlocker,
  StubRankGridProvider
} from '@/server/adapters/rank-grid';
import { GbpChecklist } from '@/components/seo/gbp-checklist';
import { RankGridHeatmap, RankGridStatsRow } from '@/components/seo/rank-grid-heatmap';
import { RankGridSection, SAMPLE_LABEL } from '@/components/seo/rank-grid-section';
import { resetEnvCacheForTests } from '@/server/env';
import {
  HEX_POINT_COUNTS,
  SQUARE_POINT_COUNTS,
  distanceMiles,
  generateGrid,
  gridSpacingMiles,
  type GridSettings
} from '@/server/rank-grid/grid';
import { GBP_CHECKLIST_TEMPLATE } from '@/server/rank-grid';
import {
  describeImportedGeometry,
  parseGridImport,
  RankGridImportError
} from '@/server/rank-grid/import';
import { computeRankGridStats, rankBand } from '@/server/rank-grid/stats';
import { envFlags } from '../../scripts/flag-registry';

// SPEC-SEO addendum: rank grid and GBP checklist. Pure checks. Nothing here touches the network.
const MCKINNEY = { lat: 33.1972, lng: -96.6398 }; // approximate McKinney TX centre, not a street address
const settings = (o: Partial<GridSettings> = {}): GridSettings => ({
  shape: 'hex',
  pointCount: 19,
  radiusMiles: 3,
  center: MCKINNEY,
  ...o
});

const BASE_ENV = {
  APP_BASE_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://u:p@localhost:5432/x',
  DATABASE_URL_AUTH: 'postgres://u:p@localhost:5432/x',
  BETTER_AUTH_SECRET: 'unit-only-secret-not-real-000000000000',
  APP_ENCRYPTION_KEY: 'unit-only-encryption-key-not-real'
};
const setEnv = (extra: Record<string, string> = {}) => {
  for (const [k, v] of Object.entries({ ...BASE_ENV, ...extra })) vi.stubEnv(k, v);
  resetEnvCacheForTests();
};
afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCacheForTests();
});

describe('rank grid layout', () => {
  it('hex lattices have 7, 19, 37, 61 and 91 points', () => {
    for (const n of HEX_POINT_COUNTS)
      expect(generateGrid(settings({ pointCount: n }))).toHaveLength(n);
  });
  it('square layouts have 9, 25, 49 and 81 points', () => {
    for (const n of SQUARE_POINT_COUNTS)
      expect(generateGrid(settings({ shape: 'square', pointCount: n }))).toHaveLength(n);
  });
  it('hex: centre first, ring sizes 1, 6, 12, 18, and the outer ring sits at the radius', () => {
    const g = generateGrid(settings({ pointCount: 37, radiusMiles: 6 }));
    expect(g[0]).toMatchObject({ ring: 0, lat: MCKINNEY.lat, lng: MCKINNEY.lng });
    const sizes = [0, 1, 2, 3].map((r) => g.filter((p) => p.ring === r).length);
    expect(sizes).toEqual([1, 6, 12, 18]);
    const corners = g.filter((p) => p.ring === 3).map((p) => distanceMiles(MCKINNEY, p));
    expect(Math.max(...corners)).toBeCloseTo(6, 1);
    for (const p of g) expect(distanceMiles(MCKINNEY, p)).toBeLessThanOrEqual(6.01);
  });
  it('hex: every inner point has six neighbours at the same spacing', () => {
    const spacing = gridSpacingMiles('hex', 37, 6);
    expect(spacing).toBeCloseTo(2, 5);
    const g = generateGrid(settings({ pointCount: 37, radiusMiles: 6 }));
    for (const p of g.filter((q) => q.ring < 3)) {
      const near = g.filter((q) => q !== p && distanceMiles(p, q) < spacing * 1.05);
      expect(near).toHaveLength(6);
      for (const q of near) expect(distanceMiles(p, q)).toBeCloseTo(spacing, 1);
    }
  });
  it('square: even spacing, edges at the radius, business at the centre', () => {
    const g = generateGrid(settings({ shape: 'square', pointCount: 25, radiusMiles: 4 }));
    expect(gridSpacingMiles('square', 25, 4)).toBeCloseTo(2, 5);
    expect(g.some((p) => p.lat === MCKINNEY.lat && p.lng === MCKINNEY.lng)).toBe(true);
    const east = Math.max(...g.map((p) => p.eastMiles));
    expect(east).toBeCloseTo(4, 3);
    const row = g.slice(0, 5);
    for (let i = 1; i < 5; i++) expect(distanceMiles(row[i - 1]!, row[i]!)).toBeCloseTo(2, 1);
  });
  it('rejects a point count the shape does not have, a bad radius and a bad centre', () => {
    expect(() => generateGrid(settings({ pointCount: 20 }))).toThrow(/points/);
    expect(() => generateGrid(settings({ shape: 'square', pointCount: 19 }))).toThrow(/points/);
    expect(() => generateGrid(settings({ radiusMiles: 0 }))).toThrow(/Radius/);
    expect(() => generateGrid(settings({ radiusMiles: 500 }))).toThrow(/Radius/);
    expect(() => generateGrid(settings({ center: { lat: 99, lng: 0 } }))).toThrow(/latitude/);
  });
  it('is deterministic', () => {
    expect(generateGrid(settings())).toEqual(generateGrid(settings()));
  });
});

describe('rank grid stub provider', () => {
  const lookup = (point: { lat: number; lng: number }) => ({
    keyword: 'kitchen remodeling',
    businessName: 'Sample Remodeling',
    point,
    center: MCKINNEY,
    depth: 20
  });
  it('is deterministic, stays in range and gets worse with distance', async () => {
    const p = new StubRankGridProvider();
    expect(p.paid).toBe(false);
    const grid = generateGrid(settings({ pointCount: 61, radiusMiles: 8 }));
    const first = await Promise.all(grid.map((g) => p.checkPoint(lookup(g))));
    const again = await Promise.all(grid.map((g) => p.checkPoint(lookup(g))));
    expect(again).toEqual(first);
    for (const r of first) if (r.rank !== null) expect(r.rank).toBeGreaterThanOrEqual(1);
    const near = first.slice(0, 7).map((r) => r.rank ?? 99);
    const far = first.slice(-18).map((r) => r.rank ?? 99);
    expect(near.reduce((a, b) => a + b, 0) / 7).toBeLessThan(far.reduce((a, b) => a + b, 0) / 18);
  });
  it('makes no network call', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    await new StubRankGridProvider().checkPoint(lookup(MCKINNEY));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('stub mode returns the stub; live mode fails closed for the free provider', () => {
    setEnv({ PROVIDER_MODE: 'stub' });
    expect(getRankGridProvider().name).toBe('stub');
    setEnv({ PROVIDER_MODE: 'live' });
    expect(() => getRankGridProvider()).toThrowError(/No live free rank provider/);
  });
});

describe('rank grid import', () => {
  it('reads a CSV with aliases, dashes and 20+ as not found', () => {
    const g = parseGridImport(
      'keyword,business,Latitude,Longitude,Position\nkitchen remodeling,Sample Co,33.2,-96.6,3\n,,33.21,-96.61,-\n,,33.22,-96.62,20+\n,,33.23,-96.63,?\n'
    );
    expect(g.keyword).toBe('kitchen remodeling');
    expect(g.businessName).toBe('Sample Co');
    expect(g.points.map((p) => [p.rank, p.status])).toEqual([
      [3, 'ranked'],
      [null, 'not_found'],
      [null, 'not_found'],
      [null, 'incomplete']
    ]);
  });
  it('reads JSON with a points list, and a bare array', () => {
    const doc = {
      keyword: 'roofing',
      depth: 20,
      center: { lat: 33.2, lng: -96.6 },
      points: [
        { lat: 33.2, lng: -96.6, rank: 1 },
        { lat: 33.3, lng: -96.7, rank: null }
      ]
    };
    const g = parseGridImport(JSON.stringify(doc));
    expect(g.center).toEqual({ lat: 33.2, lng: -96.6 });
    expect(g.points[1]).toMatchObject({ rank: null, status: 'not_found' });
    expect(parseGridImport(JSON.stringify(doc.points)).points).toHaveLength(2);
  });
  it('reads a legends-geogrid companion file and picks a lane', () => {
    const doc = {
      schema: 'geogrid-companion/v1',
      business: { name: 'Sample Deli' },
      target: { lat: 33.2, lng: -96.6 },
      study: { depth: 30 },
      lanes: [
        { lane_id: 'q1', query: 'hoagie' },
        { lane_id: 'q2', query: 'sandwich shop' }
      ],
      points: [
        {
          lat: 33.2,
          lng: -96.6,
          by_lane: {
            q1: { target_rank: 2, status: 'complete' },
            q2: { target_rank: null, status: 'complete' }
          }
        },
        {
          lat: 33.25,
          lng: -96.6,
          by_lane: {
            q1: { target_rank: null, status: 'incomplete' },
            q2: { target_rank: 7, status: 'complete' }
          }
        }
      ]
    };
    const first = parseGridImport(JSON.stringify(doc));
    expect(first.keyword).toBe('hoagie');
    expect(first.depth).toBe(30);
    expect(first.lanes).toHaveLength(2);
    expect(first.points.map((p) => p.status)).toEqual(['ranked', 'incomplete']);
    const second = parseGridImport(JSON.stringify(doc), { lane: 'sandwich shop' });
    expect(second.points.map((p) => p.rank)).toEqual([null, 7]);
    expect(() => parseGridImport(JSON.stringify(doc), { lane: 'nope' })).toThrow(
      RankGridImportError
    );
  });
  it('rejects bad files with a message that says where', () => {
    const bad: [string, RegExp][] = [
      ['', /empty/],
      ['lat,lng\n1,2\n', /latitude, longitude and rank/],
      ['lat,lng,rank\n33,-96,abc\n', /Row 2.*not a rank/],
      ['lat,lng,rank\n33,-96,0\n', /Row 2.*1 to 100/],
      ['lat,lng,rank\n33,-96,2.5\n', /Row 2/],
      ['lat,lng,rank\n99,-96,2\n', /Row 2.*out of range/],
      ['lat,lng,rank\n33,,2\n', /Row 2.*longitude/],
      ['lat,lng,rank,depth\n33,-96,25,20\n', /deeper than/],
      ['lat,lng,rank\n"33,-96,2\n', /quote/],
      ['{"points": 5}', /points/],
      ['{not json', /valid JSON/],
      ['lat,lng,rank\n', /at least one point/]
    ];
    for (const [text, re] of bad) expect(() => parseGridImport(text), text).toThrowError(re);
    const many = `lat,lng,rank\n${Array.from({ length: 201 }, () => '33,-96,1').join('\n')}`;
    expect(() => parseGridImport(many)).toThrowError(/most allowed is 200/);
    expect(() => parseGridImport('x'.repeat(1_000_001))).toThrowError(/1 MB/);
  });
  it('works out a centre and radius when the file gives none', () => {
    const g = parseGridImport('lat,lng,rank\n33.2,-96.6,1\n33.2,-96.5,2\n');
    const geo = describeImportedGeometry(g);
    expect(geo.center.lng).toBeCloseTo(-96.55, 5);
    expect(geo.radiusMiles).toBeGreaterThan(2);
  });
});

describe('rank grid sample file', () => {
  it('the Kangaroo McKinney sample file imports, is labelled sample data, and is a 19 point hex grid', () => {
    const text = readFileSync(
      join(__dirname, '../../../docs/rank-grid/samples/kangaroo-mckinney-SAMPLE-DATA.csv'),
      'utf8'
    );
    const g = parseGridImport(text);
    expect(g.businessName).toContain('SAMPLE DATA');
    expect(g.keyword).toBe('kitchen remodeling');
    expect(g.points).toHaveLength(19);
    expect(g.center).toEqual(MCKINNEY);
  });
});

describe('rank grid numbers', () => {
  it('computes average rank, top 3 and top 10 from checked spots only', () => {
    const s = computeRankGridStats([
      { rank: 1, status: 'ranked' },
      { rank: 3, status: 'ranked' },
      { rank: 9, status: 'ranked' },
      { rank: 15, status: 'ranked' },
      { rank: null, status: 'not_found' },
      { rank: null, status: 'not_found' },
      { rank: null, status: 'incomplete' }
    ]);
    expect(s).toMatchObject({
      total: 7,
      checked: 6,
      found: 4,
      notFound: 2,
      incomplete: 1,
      averageRank: 7
    });
    expect(s.top3Percent).toBeCloseTo(33.3, 1);
    expect(s.top10Percent).toBe(50);
  });
  it('an empty or all-missing run gives zeros and no average', () => {
    expect(computeRankGridStats([])).toMatchObject({
      averageRank: null,
      top3Percent: 0,
      top10Percent: 0
    });
    expect(computeRankGridStats([{ rank: null, status: 'not_found' }]).averageRank).toBeNull();
  });
  it('bands match the legend', () => {
    expect(rankBand({ rank: 3, status: 'ranked' })).toBe('top3');
    expect(rankBand({ rank: 4, status: 'ranked' })).toBe('top10');
    expect(rankBand({ rank: 10, status: 'ranked' })).toBe('top10');
    expect(rankBand({ rank: 11, status: 'ranked' })).toBe('beyond');
    expect(rankBand({ rank: null, status: 'not_found' })).toBe('none');
    expect(rankBand({ rank: null, status: 'incomplete' })).toBe('unknown');
  });
});

describe('paid rank provider stays off', () => {
  const fakeOk = (items: object[]) =>
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ tasks: [{ status_code: 20000, result: [{ items }] }] })
    }));
  it('is off by default and says why, before any provider is built', () => {
    setEnv({ PROVIDER_MODE: 'stub' });
    expect(paidProviderBlocker()).toMatch(/switched off/);
    const fetchSpy = vi.fn();
    expect(() => getPaidRankGridProvider(fetchSpy as never)).toThrowError(/switched off/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it('needs live mode and credentials even when the flag is on', () => {
    setEnv({ RANK_GRID_PAID_PROVIDER_ENABLED: 'true', PROVIDER_MODE: 'stub' });
    expect(paidProviderBlocker()).toMatch(/PROVIDER_MODE=live/);
    setEnv({ RANK_GRID_PAID_PROVIDER_ENABLED: 'true', PROVIDER_MODE: 'live' });
    expect(paidProviderBlocker()).toMatch(/credentials/);
    setEnv({
      RANK_GRID_PAID_PROVIDER_ENABLED: 'true',
      PROVIDER_MODE: 'live',
      RANK_GRID_DATAFORSEO_LOGIN: 'a',
      RANK_GRID_DATAFORSEO_PASSWORD: 'b'
    });
    expect(paidProviderBlocker()).toBeNull();
  });
  it('the DataForSEO provider matches by place id or name, and returns null when absent', async () => {
    const fetchImpl = fakeOk([
      { type: 'maps_search', rank_group: 1, title: 'Other Co', place_id: 'x' },
      { type: 'maps_search', rank_group: 4, title: 'Sample Remodeling LLC', place_id: 'y' }
    ]);
    const p = new DataForSeoRankGridProvider({ login: 'l', password: 'p' }, fetchImpl as never);
    const lookup = {
      keyword: 'k',
      businessName: 'Sample Remodeling',
      point: MCKINNEY,
      center: MCKINNEY,
      depth: 20
    };
    expect(await p.checkPoint(lookup)).toEqual({ rank: 4 });
    expect(await p.checkPoint({ ...lookup, businessName: 'Nobody', placeId: 'x' })).toEqual({
      rank: 1
    });
    expect(await p.checkPoint({ ...lookup, businessName: 'Nobody' })).toEqual({ rank: null });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
  it('a provider error is an error, not a silent not-found', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const p = new DataForSeoRankGridProvider({ login: 'l', password: 'p' }, fetchImpl as never);
    await expect(
      p.checkPoint({
        keyword: 'k',
        businessName: 'b',
        point: MCKINNEY,
        center: MCKINNEY,
        depth: 20
      })
    ).rejects.toThrow();
  });
});

describe('rank grid screen', () => {
  const grid = generateGrid(settings());
  const pts = grid.map((g, i) => ({
    index: i,
    lat: g.lat,
    lng: g.lng,
    rank: i % 5 === 4 ? null : i + 1,
    status: i % 5 === 4 ? ('not_found' as const) : ('ranked' as const)
  }));
  const stats = computeRankGridStats(pts);
  const html = (isSample: boolean) =>
    renderToStaticMarkup(
      createElement(RankGridHeatmap, {
        points: pts,
        shape: 'hex',
        center: MCKINNEY,
        keyword: 'kitchen remodeling',
        isSample,
        stats,
        depth: 20
      })
    );
  it('draws one cell per point with its rank, a legend and the sample label', () => {
    const out = html(true);
    expect((out.match(/data-point=/g) ?? []).length).toBe(19);
    expect(out).toContain('SAMPLE DATA');
    expect(out).toContain('Sample data. Rank map for kitchen remodeling');
    for (const label of ['Top 3', '4 to 10', '11 and below', 'Not found'])
      expect(out).toContain(label);
    expect(out).toContain('>1</text>');
    expect(out).toContain('\u2013');
    expect(html(false)).not.toContain('SAMPLE DATA');
  });
  it('shows the numbers and never talks about revenue or calls', () => {
    const out = renderToStaticMarkup(createElement(RankGridStatsRow, { stats })) + html(true);
    expect(out).toContain('Average rank');
    expect(out).toContain('In the top 3');
    expect(out).toContain('In the top 10');
    expect(out).not.toMatch(/revenue|calls|leads|\$/i);
  });
  it('the section shows the sample banner, the run picker and an empty state', () => {
    const run = {
      id: '11111111-1111-4111-8111-111111111111',
      keyword: 'kitchen remodeling',
      businessName: '',
      gridShape: 'hex',
      pointCount: 19,
      radiusMiles: '3.00',
      centerLat: MCKINNEY.lat,
      centerLng: MCKINNEY.lng,
      depth: 20,
      ranOn: '2026-12-25',
      source: 'sample',
      provider: 'stub',
      isSample: true,
      paidLookups: 0,
      note: '',
      stats
    };
    const base = {
      enabled: true as const,
      runs: [run],
      selected: run,
      points: pts.map((p) => ({
        pointIndex: p.index,
        lat: p.lat,
        lng: p.lng,
        rank: p.rank,
        status: p.status
      })),
      budget: null,
      gbp: []
    };
    const out = renderToStaticMarkup(
      createElement(RankGridSection, { data: base as never, basePath: '/x', canWrite: false })
    );
    expect(out).toContain(SAMPLE_LABEL);
    expect(out).toContain('name="run"');
    expect(out).toContain('Show every spot as a list');
    expect(out).not.toContain('Add a run');
    const empty = renderToStaticMarkup(
      createElement(RankGridSection, {
        data: { ...base, runs: [], selected: null, points: [] } as never,
        basePath: '/x',
        canWrite: false
      })
    );
    expect(empty).toContain('No rank grid has been run yet.');
  });
});

describe('GBP checklist screen', () => {
  const items = GBP_CHECKLIST_TEMPLATE.map((t, i) => ({
    id: `id${i}`,
    title: t.title,
    status: i === 0 ? 'done' : 'todo',
    note: '',
    checkedAt: i === 0 ? '2026-12-25T10:00:00Z' : null,
    checkedByName: i === 0 ? 'Sample Admin' : null
  }));
  it('has the seven Sterling Sky items and the rule-breaking tips are warnings, not advice', () => {
    expect(GBP_CHECKLIST_TEMPLATE).toHaveLength(7);
    const all = GBP_CHECKLIST_TEMPLATE.map((t) => t.title).join(' ');
    expect(all).toMatch(/most relevant service page/);
    expect(all).toMatch(/not stuffed/);
    expect(all).toMatch(/primary category/);
    expect(all).toMatch(/24\/7 only if someone answers/);
    expect(all).toMatch(/steadily/);
    expect(all).toMatch(/no gating/);
    expect(all).toMatch(/No keywords added to the business name and no fake address/);
  });
  it('the client sees status, who and when, and no forms', () => {
    const out = renderToStaticMarkup(createElement(GbpChecklist, { items, canWrite: false }));
    expect(out).toContain('1 of 7 items done');
    expect(out).toContain('checked by Sample Admin on 2026-12-25');
    expect(out).toContain('not checked yet');
    expect(out).not.toContain('<form');
  });
  it('an admin gets a form per item; empty list offers setup', () => {
    const noop = async () => {};
    const out = renderToStaticMarkup(
      createElement(GbpChecklist, { items, canWrite: true, saveAction: noop, setupAction: noop })
    );
    expect((out.match(/<form/g) ?? []).length).toBe(7);
    for (const s of ['To do', 'Doing', 'Done', 'Not applicable']) expect(out).toContain(s);
    const empty = renderToStaticMarkup(
      createElement(GbpChecklist, {
        items: [],
        canWrite: true,
        saveAction: noop,
        setupAction: noop
      })
    );
    expect(empty).toContain('Set up the checklist');
  });
});

describe('rank grid safety', () => {
  it('both flags default to off and are in the registry', () => {
    const flags = Object.fromEntries(envFlags().map((f) => [f.key, f.default]));
    expect(flags.RANK_GRID_ENABLED).toBe('false');
    expect(flags.RANK_GRID_PAID_PROVIDER_ENABLED).toBe('false');
    const registry = readFileSync(join(__dirname, '../../../docs/saas/FLAG-REGISTRY.md'), 'utf8');
    expect(registry).toContain('RANK_GRID_ENABLED');
    expect(registry).toContain('RANK_GRID_PAID_PROVIDER_ENABLED');
  });
  it('the module and adapter import nothing from messaging, outbound, email, sms or voice', () => {
    const roots = ['src/server/rank-grid', 'src/server/adapters/rank-grid', 'src/components/seo'];
    const files: string[] = [];
    const walk = (p: string) => {
      if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
      else files.push(p);
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files)
      expect(readFileSync(f, 'utf8'), f).not.toMatch(
        /from ['"][^'"]*(messag|outbound|email|sms|voice|twilio|resend)[^'"]*['"]/i
      );
  });
  it('only the paid adapter uses fetch, and no scraping of Google Maps pages exists', () => {
    for (const f of [
      'src/server/rank-grid/grid.ts',
      'src/server/rank-grid/import.ts',
      'src/server/rank-grid/stats.ts',
      'src/server/rank-grid/index.ts'
    ])
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/\bfetch\(/);
    const adapter = readFileSync('src/server/adapters/rank-grid/index.ts', 'utf8');
    expect(adapter).not.toMatch(/google\.com\/maps|maps\.google/);
    expect(adapter).toContain('api.dataforseo.com');
  });
});
