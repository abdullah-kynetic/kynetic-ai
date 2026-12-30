import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RankGridProvider } from '@/server/adapters/rank-grid';
import { DataForSeoRankGridProvider } from '@/server/adapters/rank-grid';
import type { Actor } from '@/server/auth/permissions';
import { resetEnvCacheForTests } from '@/server/env';
import { importRankGridRun, runPaidRankGrid, type RankGridRunInput } from '@/server/rank-grid';
import { parseGridImport, RankGridImportError } from '@/server/rank-grid/import';

// KOS-118: offline checks for rank grid imports and the paid-run budget and failure paths.
// No database, no network. Storage is a fake transaction that records writes. Any real fetch fails the test.
vi.mock('@/server/modules', () => ({
  requireModule: vi.fn(async () => undefined)
}));
vi.mock('@/server/audit', () => ({ audit: vi.fn(async () => undefined) }));

type Op = { kind: 'select' | 'insert' | 'update'; values?: unknown };
function fakeTx(script: { settings?: Record<string, unknown> | null; used?: number }) {
  const ops: Op[] = [];
  let selects = 0;
  let inserts = 0;
  const chain = (kind: Op['kind'], result: () => unknown) => {
    const op: Op = { kind };
    ops.push(op);
    // Awaiting the chain directly (select/insert without returning) yields the scripted rows.
    const c = Promise.resolve(kind === 'update' ? undefined : result()) as Promise<unknown> &
      Record<string, unknown>;
    for (const m of ['from', 'where', 'for', 'limit', 'onConflictDoUpdate', 'orderBy'])
      c[m] = () => c;
    c.values = (v: unknown) => {
      op.values = v;
      return c;
    };
    c.set = (v: unknown) => {
      op.values = v;
      return c;
    };
    c.returning = () => Promise.resolve(result());
    return c;
  };
  const tx = {
    select: () =>
      chain('select', () => {
        selects += 1;
        return selects === 1
          ? script.settings
            ? [script.settings]
            : []
          : [{ n: script.used ?? 0 }];
      }),
    insert: () =>
      chain('insert', () => {
        inserts += 1;
        return [{ id: `row-${inserts}` }];
      }),
    update: () =>
      chain('update', () => {
        const last = ops.filter((o) => o.kind === 'update').at(-1)!;
        return [{ id: 'row-1', ...(last.values as object) }];
      })
  };
  return { tx: tx as never, ops };
}

const BASE_ENV = {
  APP_BASE_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://u:p@localhost:5432/x',
  DATABASE_URL_AUTH: 'postgres://u:p@localhost:5432/x',
  BETTER_AUTH_SECRET: 'unit-only-secret-not-real-000000000000',
  APP_ENCRYPTION_KEY: 'unit-only-encryption-key-not-real',
  PROVIDER_MODE: 'live',
  OUTBOUND_ENABLED: 'false',
  RANK_GRID_ENABLED: 'true',
  RANK_GRID_PAID_PROVIDER_ENABLED: 'true',
  RANK_GRID_DATAFORSEO_LOGIN: 'fake-login',
  RANK_GRID_DATAFORSEO_PASSWORD: 'fake-password'
};
const fetchSpy = vi.fn(async () => {
  throw new Error('UNMOCKED NETWORK CALL');
});
beforeEach(() => {
  for (const [k, v] of Object.entries(BASE_ENV)) vi.stubEnv(k, v);
  resetEnvCacheForTests();
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetEnvCacheForTests();
  // Every test must leave the network untouched.
  expect(fetchSpy).not.toHaveBeenCalled();
});

const ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const TENANT = '00000000-0000-4000-8000-0000000000a1';
const ctx = { tenantId: TENANT, userId: ADMIN_ID, role: 'admin' as const };
const admin = {
  userId: ADMIN_ID,
  kyneticRole: 'admin',
  membership: null,
  viewAs: null
} as Actor;
const grid = (o: Partial<RankGridRunInput> = {}): RankGridRunInput => ({
  keyword: 'Kitchen Remodeling',
  businessName: 'Sample Remodeling',
  shape: 'hex',
  pointCount: 19,
  radiusMiles: 3,
  center: { lat: 33.1972, lng: -96.6398 },
  ranOn: '2026-12-10',
  ...o
});
const settings = (o: Record<string, unknown> = {}) => ({
  paidEnabled: true,
  maxLookupsPerRun: 19,
  maxLookupsPerMonth: 100,
  ...o
});
const fake = (impl: (n: number) => number | null | Error) => {
  const calls = { n: 0 };
  const provider: RankGridProvider = {
    name: 'fake-paid',
    paid: true,
    async checkPoint() {
      calls.n += 1;
      const r = impl(calls.n);
      if (r instanceof Error) throw r;
      return { rank: r };
    }
  };
  return { provider, calls };
};
const pointsWritten = (ops: Op[]) =>
  ops.filter((o) => o.kind === 'insert' && Array.isArray(o.values)) as {
    values: { status: string; rank: number | null }[];
  }[];

describe('rank grid import: valid and invalid points', () => {
  it('CSV with one valid and one invalid point rejects the file and names the bad row', () => {
    const csv = 'lat,lng,rank\n33.20,-96.64,3\n33.21,-96.65,banana\n';
    expect(() => parseGridImport(csv)).toThrow(RankGridImportError);
    expect(() => parseGridImport(csv)).toThrow(/Row 3: "banana" is not a rank/);
  });
  it('JSON with one valid and one invalid point names the bad point and keeps nothing', () => {
    const json = JSON.stringify({
      points: [
        { lat: 33.2, lng: -96.6, rank: 2 },
        { lat: 95, lng: -96.6, rank: 1 }
      ]
    });
    expect(() => parseGridImport(json)).toThrow(/Point 2: latitude 95 is out of range/);
  });
  it('valid point alone parses with status ranked; "20+" and "?" map to not_found and incomplete', () => {
    const g = parseGridImport('lat,lng,rank\n33.2,-96.6,3\n33.3,-96.6,20+\n33.4,-96.6,?\n');
    expect(g.points.map((p) => [p.rank, p.status])).toEqual([
      [3, 'ranked'],
      [null, 'not_found'],
      [null, 'incomplete']
    ]);
  });
  it.each([
    ['rank 0', 'lat,lng,rank\n33.2,-96.6,0\n', /Row 2: rank must be from 1 to 100/],
    ['rank 101', 'lat,lng,rank\n33.2,-96.6,101\n', /Row 2: rank must be from 1 to 100/],
    ['blank latitude', 'lat,lng,rank\n,-96.6,3\n', /Row 2: latitude is missing/],
    ['longitude 181', 'lat,lng,rank\n33.2,181,3\n', /longitude 181 is out of range/],
    ['missing rank column', 'lat,lng\n33.2,-96.6\n', /latitude, longitude and rank columns/],
    ['unclosed quote', 'lat,lng,rank\n"33.2,-96.6,3\n', /opening quote that never closes/],
    ['header only', 'lat,lng,rank\n', /header row and at least one point/],
    [
      'rank deeper than depth',
      'lat,lng,rank,depth\n33.2,-96.6,30,20\n',
      /deeper than the stated depth/
    ],
    ['depth 0', 'lat,lng,rank,depth\n33.2,-96.6,3,0\n', /Depth must be a whole number/]
  ])('rejects %s', (_n, csv, msg) => {
    expect(() => parseGridImport(csv)).toThrow(msg);
  });
  it('rejects empty, oversized, invalid JSON, non-object points and too many points', () => {
    expect(() => parseGridImport('  ')).toThrow(/empty/);
    expect(() => parseGridImport('x'.repeat(1_000_001))).toThrow(/larger than 1 MB/);
    expect(() => parseGridImport('{oops')).toThrow(/not valid JSON/);
    expect(() => parseGridImport('[1]')).toThrow(/Point 1 is not an object/);
    expect(() => parseGridImport('[]')).toThrow(/no points/);
    const many = Array.from({ length: 201 }, () => ({
      lat: 33,
      lng: -96,
      rank: 1
    }));
    expect(() => parseGridImport(JSON.stringify(many))).toThrow(/most allowed is/);
  });
  it('geogrid-companion: unknown lane and missing lane result are rejected', () => {
    const doc = {
      schema: 'geogrid-companion/v1',
      lanes: [{ lane_id: 'a', query: 'kitchen' }],
      points: [{ lat: 33, lng: -96, by_lane: {} }]
    };
    expect(() => parseGridImport(JSON.stringify(doc), { lane: 'zzz' })).toThrow(/no lane "zzz"/);
    expect(() => parseGridImport(JSON.stringify(doc))).toThrow(/Point 1 has no result for lane/);
  });
});

describe('importRankGridRun with mocked storage', () => {
  it('a bad point is reported as VALIDATION_FAILED and nothing is written', async () => {
    const { tx, ops } = fakeTx({});
    await expect(
      importRankGridRun(
        ctx,
        admin,
        { text: 'lat,lng,rank\n33.2,-96.6,3\n33.3,-96.6,nope\n', keyword: 'k' },
        { tx }
      )
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      message: expect.stringContaining('Row 3')
    });
    expect(ops).toHaveLength(0);
  });
  it('a valid file with no keyword anywhere is refused before storage', async () => {
    const { tx, ops } = fakeTx({});
    await expect(
      importRankGridRun(ctx, admin, { text: 'lat,lng,rank\n33.2,-96.6,3\n' }, { tx })
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect(ops).toHaveLength(0);
  });
  it('a valid file is stored as source import with its points', async () => {
    const { tx, ops } = fakeTx({});
    await importRankGridRun(
      ctx,
      admin,
      { text: 'lat,lng,rank\n33.2,-96.6,3\n33.3,-96.6,\n', keyword: 'K' },
      { tx }
    );
    const run = ops.find((o) => o.kind === 'insert')!.values as {
      source: string;
      pointCount: number;
      paidLookups: number;
    };
    expect([run.source, run.pointCount, run.paidLookups]).toEqual(['import', 2, 0]);
    expect(pointsWritten(ops)[0]!.values.map((p) => p.status)).toEqual(['ranked', 'not_found']);
  });
});

describe('paid run: budget and failure paths with a fake provider', () => {
  it('a run that needs more than the per-run limit is refused: no lookup, no write', async () => {
    const { tx, ops } = fakeTx({
      settings: settings({ maxLookupsPerRun: 18 })
    });
    const { provider, calls } = fake(() => 5);
    await expect(runPaidRankGrid(ctx, admin, grid(), { tx, provider })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/needs 19 lookups; the limit per run is 18\. Nothing was run/)
    });
    expect(calls.n).toBe(0);
    expect(ops.filter((o) => o.kind !== 'select')).toHaveLength(0);
  });
  it('a run that would pass the month budget is refused: no lookup, no write', async () => {
    const { tx, ops } = fakeTx({
      settings: settings({ maxLookupsPerMonth: 30 }),
      used: 12
    });
    const { provider, calls } = fake(() => 5);
    await expect(runPaidRankGrid(ctx, admin, grid(), { tx, provider })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('12 of 30 are used this month')
    });
    expect(calls.n).toBe(0);
    expect(ops.filter((o) => o.kind !== 'select')).toHaveLength(0);
  });
  it('exactly reaching the month budget is allowed (boundary)', async () => {
    const { tx } = fakeTx({
      settings: settings({ maxLookupsPerMonth: 30 }),
      used: 11
    });
    const { provider, calls } = fake(() => 5);
    await runPaidRankGrid(ctx, admin, grid(), { tx, provider });
    expect(calls.n).toBe(19);
  });
  it('missing settings row, paidEnabled false and zero caps all refuse before any lookup', async () => {
    for (const s of [null, settings({ paidEnabled: false }), settings({ maxLookupsPerRun: 0 })]) {
      const { tx, ops } = fakeTx({ settings: s });
      const { provider, calls } = fake(() => 5);
      await expect(runPaidRankGrid(ctx, admin, grid(), { tx, provider })).rejects.toBeDefined();
      expect(calls.n).toBe(0);
      expect(ops.filter((o) => o.kind !== 'select')).toHaveLength(0);
    }
  });
  it('provider failing at point 3 stops calling, marks the remaining 17 points incomplete and records 3 lookups', async () => {
    const { tx, ops } = fakeTx({ settings: settings() });
    const { provider, calls } = fake((n) => (n === 3 ? new Error('boom') : 4));
    const row = (await runPaidRankGrid(ctx, admin, grid(), {
      tx,
      provider
    })) as unknown as { paidLookups: number; note: string };
    expect(calls.n).toBe(3);
    expect(row.paidLookups).toBe(3);
    expect(row.note).toBe('Stopped at point 3 of 19: the provider returned an error.');
    const statuses = pointsWritten(ops)[0]!.values.map((p) => p.status);
    expect(statuses).toHaveLength(19);
    expect(statuses.filter((s) => s === 'incomplete')).toHaveLength(17);
    expect(statuses.filter((s) => s === 'ranked')).toHaveLength(2);
    expect(
      pointsWritten(ops)[0]!
        .values.filter((p) => p.status === 'incomplete')
        .every((p) => p.rank === null)
    ).toBe(true);
  });
  it('provider failing at the very first point leaves all 19 incomplete and 1 lookup counted', async () => {
    const { tx, ops } = fakeTx({ settings: settings() });
    const { provider, calls } = fake(() => new Error('down'));
    const row = (await runPaidRankGrid(ctx, admin, grid(), {
      tx,
      provider
    })) as unknown as { paidLookups: number };
    expect(calls.n).toBe(1);
    expect(row.paidLookups).toBe(1);
    expect(pointsWritten(ops)[0]!.values.every((p) => p.status === 'incomplete')).toBe(true);
  });
  it('null ranks become not_found, and the reservation insert carries the full need', async () => {
    const { tx, ops } = fakeTx({ settings: settings() });
    const { provider } = fake((n) => (n % 2 ? null : 6));
    await runPaidRankGrid(ctx, admin, grid(), { tx, provider });
    const reserved = ops.find((o) => o.kind === 'insert')!.values as {
      paidLookups: number;
      source: string;
    };
    expect([reserved.source, reserved.paidLookups]).toEqual(['paid', 19]);
    const s = pointsWritten(ops)[0]!.values.map((p) => p.status);
    expect(s.filter((x) => x === 'not_found')).toHaveLength(10);
  });
  it.each([
    ['flag off', { RANK_GRID_PAID_PROVIDER_ENABLED: 'false' }, /RANK_GRID_PAID_PROVIDER_ENABLED/],
    ['stub mode', { PROVIDER_MODE: 'stub' }, /PROVIDER_MODE=live/],
    ['no credentials', { RANK_GRID_DATAFORSEO_LOGIN: undefined }, /no credentials/],
    ['rank grid off', { RANK_GRID_ENABLED: 'false' }, /switched off/]
  ])('blocked by %s before storage is touched', async (_n, env, msg) => {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v as string | undefined);
    resetEnvCacheForTests();
    const { tx, ops } = fakeTx({ settings: settings() });
    const { provider, calls } = fake(() => 5);
    await expect(runPaidRankGrid(ctx, admin, grid(), { tx, provider })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      message: expect.stringMatching(msg)
    });
    expect(calls.n).toBe(0);
    expect(ops).toHaveLength(0);
  });
  it('non-admin actor is refused', async () => {
    const { tx, ops } = fakeTx({ settings: settings() });
    const owner = {
      userId: ADMIN_ID,
      kyneticRole: null,
      membership: null,
      viewAs: null
    } as unknown as Actor;
    await expect(
      runPaidRankGrid(ctx, owner, grid(), {
        tx,
        provider: fake(() => 1).provider
      })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(ops).toHaveLength(0);
  });
});

describe('DataForSeoRankGridProvider with a fake fetch', () => {
  const lookup = {
    keyword: 'k',
    businessName: 'Acme Remodeling',
    point: { lat: 1, lng: 1 },
    center: { lat: 1, lng: 1 },
    depth: 20
  };
  const mk = (res: { ok: boolean; status: number; body?: unknown }) => {
    const f = vi.fn(async () => ({
      ok: res.ok,
      status: res.status,
      json: async () => res.body
    }));
    return {
      f,
      p: new DataForSeoRankGridProvider({ login: 'l', password: 'p' }, f)
    };
  };
  it('HTTP error and non-20000 task status throw PROVIDER_ERROR', async () => {
    await expect(mk({ ok: false, status: 500 }).p.checkPoint(lookup)).rejects.toMatchObject({
      code: 'PROVIDER_ERROR'
    });
    await expect(
      mk({
        ok: true,
        status: 200,
        body: { tasks: [{ status_code: 40000 }] }
      }).p.checkPoint(lookup)
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
    await expect(
      mk({ ok: true, status: 200, body: {} }).p.checkPoint(lookup)
    ).rejects.toMatchObject({ code: 'PROVIDER_ERROR' });
  });
  it('matches by name or place id, otherwise returns null; sends one request', async () => {
    const body = (items: unknown[]) => ({
      tasks: [{ status_code: 20000, result: [{ items }] }]
    });
    const a = mk({
      ok: true,
      status: 200,
      body: body([{ rank_group: 4, title: 'ACME remodeling LLC' }])
    });
    expect(await a.p.checkPoint(lookup)).toEqual({ rank: 4 });
    expect(a.f).toHaveBeenCalledTimes(1);
    const b = mk({
      ok: true,
      status: 200,
      body: body([{ rank_group: 2, title: 'Other', place_id: 'P1' }])
    });
    expect(await b.p.checkPoint({ ...lookup, placeId: 'P1' })).toEqual({
      rank: 2
    });
    const c = mk({
      ok: true,
      status: 200,
      body: body([{ rank_group: 2, title: 'Other' }])
    });
    expect(await c.p.checkPoint(lookup)).toEqual({ rank: null });
  });
});

describe('network guard', () => {
  it('the global fetch stub is in place and throws if used', async () => {
    await expect(fetch('https://api.dataforseo.com/')).rejects.toThrow('UNMOCKED NETWORK CALL');
    fetchSpy.mockClear();
  });
});
