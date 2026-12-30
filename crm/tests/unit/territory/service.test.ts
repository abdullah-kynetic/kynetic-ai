import { PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';
import type { Db } from '@/server/db/client';
import type { PlatformContext } from '@/server/tenancy';
import { AppError } from '@/server/errors';
import {
  claimTerritory,
  classifyDistance,
  distanceMiles,
  getTerritorySettings,
  listTerritories,
  releaseTerritory,
  ruleOnTerritory,
  saveTerritorySettings
} from '@/server/territory';

// Offline tests for the territory service. A fake in-memory Db stands in for Postgres and mirrors
// the documented SQL-function rules using the geo mirror (radius 60, margin 5). No network, no
// real database; fetch and node:net are made to fail. KOS-152.

const dialect = new PgDialect();
const ADMIN = {
  userId: '11111111-1111-4111-8111-111111111111',
  role: 'admin' as const
};
const VA = {
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'va' as const
};
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BASE = { lat: 33, lng: -97 };
const MILE = 69.0934;
const north = (m: number) => ({ lat: BASE.lat + m / MILE, lng: BASE.lng });

type T = {
  id: string;
  tenant: string;
  niche: string;
  lat: number;
  lng: number;
  status: 'active' | 'pending_ruling' | 'released';
  neighbors: { tenant_id: string; distance_miles: number }[];
  note: string | null;
  reason: string | null;
};

class FakeDb {
  territories: T[] = [];
  settings = { radius: 60, margin: 5 };
  audits: { action: string; params: unknown[] }[] = [];
  calls: string[] = [];
  role: string | null = null;
  seq = 0;

  transaction = async <R>(fn: (tx: unknown) => Promise<R>): Promise<R> => {
    const snap = JSON.stringify(this.territories);
    try {
      return await fn({ execute: (q: SQL) => this.exec(q) });
    } catch (e) {
      this.territories = JSON.parse(snap); // rollback
      throw e;
    }
  };

  private staffOnly() {
    if (this.role !== 'admin' && this.role !== 'va') throw new Error('staff only');
  }
  private adminOnly() {
    if (this.role !== 'admin') throw new Error('admin only');
  }

  private async exec(q: SQL): Promise<unknown[]> {
    const { sql: text, params } = dialect.sqlToQuery(q);
    this.calls.push(text);
    if (text.includes('set_config')) {
      this.role = String(params[2]);
      return [];
    }
    if (text.includes('insert into audit_log')) {
      this.audits.push({ action: String(params[0]), params });
      return [];
    }
    if (text.includes('admin_territory_claim')) {
      this.staffOnly();
      const [tenant, nicheRaw, lat, lng] = params as [string, string, number, number];
      if (
        !Number.isFinite(Number(lat)) ||
        Math.abs(Number(lat)) > 90 ||
        Math.abs(Number(lng)) > 180
      )
        throw new Error('invalid coordinates');
      const niche = nicheRaw.trim().toLowerCase();
      if (!niche) throw new Error('invalid niche');
      if (
        this.territories.some(
          (t) => t.tenant === tenant && t.niche === niche && t.status !== 'released'
        )
      )
        throw new Error('already holds');
      const live = this.territories.filter(
        (t) => t.niche === niche && t.status !== 'released' && t.tenant !== tenant
      );
      const near = live.map((t) => ({
        tenant_id: t.tenant,
        distance_miles: distanceMiles(
          { lat: Number(lat), lng: Number(lng) },
          { lat: t.lat, lng: t.lng }
        ),
        band: classifyDistance(
          distanceMiles({ lat: Number(lat), lng: Number(lng) }, { lat: t.lat, lng: t.lng }),
          {
            radiusMiles: this.settings.radius,
            borderlineMarginMiles: this.settings.margin
          }
        )
      }));
      const conflicts = near.filter((n) => n.band === 'conflict');
      const border = near.filter((n) => n.band === 'borderline');
      const strip = (n: (typeof near)[number]) => ({
        tenant_id: n.tenant_id,
        distance_miles: n.distance_miles
      });
      if (conflicts.length)
        return [
          {
            territory_id: null,
            outcome: 'conflict',
            conflicts: conflicts.map(strip)
          }
        ];
      const row: T = {
        id: `00000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`,
        tenant,
        niche,
        lat: Number(lat),
        lng: Number(lng),
        status: border.length ? 'pending_ruling' : 'active',
        neighbors: border.map(strip),
        note: null,
        reason: null
      };
      this.territories.push(row);
      return [
        {
          territory_id: row.id,
          outcome: border.length ? 'borderline' : 'claimed',
          conflicts: row.neighbors
        }
      ];
    }
    if (text.includes('admin_territory_rule')) {
      this.adminOnly();
      const [id, decision, note] = params as [string, string, string];
      const t = this.territories.find((x) => x.id === id);
      if (!t) throw new Error('territory not found');
      if (t.status !== 'pending_ruling') throw new Error('not pending');
      t.status = decision === 'allow' ? 'active' : 'released';
      t.note = note;
      return [{ s: t.status }];
    }
    if (text.includes('admin_territory_release')) {
      this.adminOnly();
      const [tenant, reason] = params as [string, string];
      let n = 0;
      for (const t of this.territories)
        if (t.tenant === tenant && t.status !== 'released') {
          t.status = 'released';
          t.reason = reason;
          n++;
        }
      return [{ n }];
    }
    if (text.includes('admin_territory_list')) {
      this.staffOnly();
      return this.territories.map((t) => ({
        id: t.id,
        tenant_id: t.tenant,
        tenant_name: `Synthetic ${t.tenant.slice(0, 1)}`,
        niche: t.niche,
        label: null,
        center_lat: String(t.lat),
        center_lng: String(t.lng),
        status: t.status,
        borderline_neighbors: t.neighbors,
        ruling_note: t.note,
        released_at: t.status === 'released' ? '2026-01-01T00:00:00Z' : null,
        release_reason: t.reason
      }));
    }
    if (text.includes('admin_territory_settings_get')) {
      this.staffOnly();
      return [
        {
          radius_miles: String(this.settings.radius),
          borderline_margin_miles: String(this.settings.margin)
        }
      ];
    }
    if (text.includes('admin_territory_settings_set')) {
      this.adminOnly();
      const [r, m] = params.map(Number) as [number, number];
      if (!(r > 0) || m < 0) throw new Error('violates check constraint');
      this.settings = { radius: r, margin: m };
      return [];
    }
    throw new Error(`unexpected sql: ${text}`);
  }
}

let fake: FakeDb;
let db: Db;
let fetchSpy: ReturnType<typeof vi.fn>;
const opts = () => ({ db });
const claim = (
  tenantId: string,
  p: { lat: number; lng: number },
  niche = 'remodeling',
  ctx: PlatformContext = ADMIN
) => claimTerritory(ctx, { tenantId, niche, ...p }, opts());

beforeEach(() => {
  fake = new FakeDb();
  db = fake as unknown as Db;
  fetchSpy = vi.fn(() => {
    throw new Error('network call blocked in offline test');
  });
  vi.stubGlobal('fetch', fetchSpy);
});
afterEach(() => {
  // Any network attempt fails the test even if the code swallowed the thrown error.
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

describe('claimTerritory', () => {
  it('claims when no neighbor exists and when the neighbor is well outside the limit', async () => {
    const first = await claim(A, BASE);
    expect(first.outcome).toBe('claimed');
    expect(first.territoryId).toBeTruthy();
    const far = await claim(B, north(120));
    expect(far).toMatchObject({ outcome: 'claimed', neighbors: [] });
  });

  it('two remodelers closer than the limit conflict and nothing is written', async () => {
    await claim(A, BASE);
    const r = await claim(B, north(20));
    expect(r.outcome).toBe('conflict');
    expect(r.territoryId).toBeNull();
    expect(r.neighbors[0]!.tenant_id).toBe(A);
    expect(r.neighbors[0]!.distance_miles).toBeCloseTo(20, 1);
    expect(fake.territories).toHaveLength(1);
  });

  it('boundary: 54.9 conflicts, 55.1 and 64.9 are borderline (pending), 65.1 is claimed', async () => {
    await claim(A, BASE);
    expect((await claim(B, north(54.9))).outcome).toBe('conflict');
    const lo = await claim(B, north(55.1));
    expect(lo.outcome).toBe('borderline');
    expect(fake.territories.find((t) => t.id === lo.territoryId)!.status).toBe('pending_ruling');
    await releaseTerritory(ADMIN, B, 'reset', opts());
    expect((await claim(B, north(64.9))).outcome).toBe('borderline');
    await releaseTerritory(ADMIN, B, 'reset', opts());
    expect((await claim(B, north(65.1))).outcome).toBe('claimed');
  });

  it('a different niche never conflicts at the same point', async () => {
    await claim(A, BASE);
    expect((await claim(B, BASE, 'windows')).outcome).toBe('claimed');
  });

  it('niche is case-insensitive and the same tenant cannot hold a niche twice (CONFLICT)', async () => {
    await claim(A, BASE, 'Remodeling');
    await expect(claim(A, north(500), 'remodeling')).rejects.toMatchObject({
      code: 'CONFLICT'
    });
  });

  it('invalid coordinates are rejected as VALIDATION_FAILED', async () => {
    for (const p of [
      { lat: NaN, lng: 0 },
      { lat: 91, lng: 0 },
      { lat: -91, lng: 0 },
      { lat: 0, lng: 181 },
      { lat: Infinity, lng: 0 }
    ])
      await expect(claim(A, p)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED'
      });
    await expect(claim(A, BASE, '  ')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED'
    });
    expect(fake.territories).toHaveLength(0);
  });

  it('writes one audit row with the outcome and no territory id on conflict', async () => {
    await claim(A, BASE);
    await claim(B, north(10));
    expect(fake.audits.map((a) => a.action)).toEqual(['territory.claimed', 'territory.conflict']);
  });

  it('a conflict is audited against the tenant id', async () => {
    await claim(A, BASE);
    await claim(B, north(10));
    expect(fake.audits[1]!.params).toContain(B);
  });
});

describe('released territories', () => {
  it('a released territory stops blocking new claims', async () => {
    await claim(A, BASE);
    expect((await claim(B, north(10))).outcome).toBe('conflict');
    expect(await releaseTerritory(ADMIN, A, 'cancelled', opts())).toBe(1);
    expect((await claim(B, north(10))).outcome).toBe('claimed');
  });

  it('releasing a tenant with nothing active returns 0 and is idempotent', async () => {
    expect(await releaseTerritory(ADMIN, C, 'none', opts())).toBe(0);
    await claim(A, BASE);
    expect(await releaseTerritory(ADMIN, A, 'x', opts())).toBe(1);
    expect(await releaseTerritory(ADMIN, A, 'x', opts())).toBe(0);
  });

  it('a released holder can claim again and the release reason is listed', async () => {
    await claim(A, BASE);
    await releaseTerritory(ADMIN, A, 'cancelled early', opts());
    const rows = await listTerritories(ADMIN, opts());
    expect(rows[0]).toMatchObject({
      status: 'released',
      releaseReason: 'cancelled early'
    });
    expect(rows[0]!.releasedAt).toBeTruthy();
    expect((await claim(A, BASE)).outcome).toBe('claimed');
  });

  it('refusing a borderline claim releases it; allowing activates it; a second ruling is CONFLICT', async () => {
    await claim(A, BASE);
    const b = await claim(B, north(60));
    expect(await ruleOnTerritory(ADMIN, b.territoryId!, 'refuse', 'too close', opts())).toBe(
      'released'
    );
    const c = await claim(B, north(60));
    expect(await ruleOnTerritory(ADMIN, c.territoryId!, 'allow', 'ok', opts())).toBe('active');
    await expect(
      ruleOnTerritory(ADMIN, c.territoryId!, 'allow', 'again', opts())
    ).rejects.toMatchObject({
      code: 'CONFLICT'
    });
    await expect(
      ruleOnTerritory(ADMIN, '99999999-9999-4999-8999-999999999999', 'allow', 'n', opts())
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('listTerritories and settings', () => {
  it('maps rows to camelCase with numeric coordinates and borderline neighbors', async () => {
    await claim(A, BASE);
    await claim(B, north(60));
    const rows = await listTerritories(ADMIN, opts());
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      status: 'pending_ruling',
      niche: 'remodeling',
      rulingNote: null
    });
    expect(typeof rows[1]!.centerLat).toBe('number');
    expect(rows[1]!.borderlineNeighbors[0]!.tenant_id).toBe(A);
  });

  it('settings read as numbers; widening the radius turns a clear claim into a conflict', async () => {
    expect(await getTerritorySettings(ADMIN, opts())).toEqual({
      radiusMiles: 60,
      borderlineMarginMiles: 5
    });
    await claim(A, BASE);
    await saveTerritorySettings(ADMIN, { radiusMiles: 100, borderlineMarginMiles: 5 }, opts());
    expect(await getTerritorySettings(ADMIN, opts())).toEqual({
      radiusMiles: 100,
      borderlineMarginMiles: 5
    });
    expect((await claim(B, north(70))).outcome).toBe('conflict');
    expect(fake.audits.map((a) => a.action)).toContain('territory.settings');
  });

  it('invalid settings are VALIDATION_FAILED', async () => {
    await expect(
      saveTerritorySettings(ADMIN, { radiusMiles: 0, borderlineMarginMiles: 5 }, opts())
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('unauthorized synthetic callers', () => {
  it.each(['owner', 'staff', 'system'])(
    'role %s is refused before touching the database',
    async (role) => {
      const ctx = { userId: ADMIN.userId, role } as never;
      // DEFECT D-3: schema rejection surfaces as a raw ZodError, not an AppError.
      await expect(
        claimTerritory(ctx, { tenantId: A, niche: 'remodeling', ...BASE }, opts())
      ).rejects.toThrow();
      await expect(listTerritories(ctx, opts())).rejects.toThrow();
      expect(fake.calls).toHaveLength(0);
    }
  );

  it('a malformed user id is refused before touching the database', async () => {
    await expect(listTerritories({ userId: 'nope', role: 'admin' }, opts())).rejects.toThrow();
    expect(fake.calls).toHaveLength(0);
  });

  it('a VA may claim and list but rulings, release and settings writes are FORBIDDEN', async () => {
    expect((await claim(A, BASE, 'remodeling', VA)).outcome).toBe('claimed');
    expect(await listTerritories(VA, opts())).toHaveLength(1);
    const id = fake.territories[0]!.id;
    await expect(ruleOnTerritory(VA, id, 'allow', 'n', opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(releaseTerritory(VA, A, 'n', opts())).rejects.toMatchObject({
      code: 'FORBIDDEN'
    });
    await expect(
      saveTerritorySettings(VA, { radiusMiles: 10, borderlineMarginMiles: 1 }, opts())
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(fake.territories[0]!.status).toBe('active');
  });

  it('a forbidden call rolls back and writes no audit row', async () => {
    await claim(A, BASE, 'remodeling', VA);
    const before = fake.audits.length;
    await expect(releaseTerritory(VA, A, 'n', opts())).rejects.toBeInstanceOf(AppError);
    expect(fake.audits.length).toBe(before);
  });
});

describe('error mapping for unknown failures', () => {
  it('rethrows an unrecognized database error unchanged', async () => {
    const boom = new Error('connection terminated');
    const broken = {
      transaction: async () => {
        throw boom;
      }
    } as unknown as Db;
    await expect(listTerritories(ADMIN, { db: broken })).rejects.toBe(boom);
    await expect(
      claimTerritory(ADMIN, { tenantId: A, niche: 'x', ...BASE }, { db: broken })
    ).rejects.toBe(boom);
  });

  it('client/territory not found maps to NOT_FOUND', async () => {
    const nf = {
      transaction: async () => {
        throw new Error('client not found');
      }
    } as unknown as Db;
    await expect(
      claimTerritory(ADMIN, { tenantId: A, niche: 'x', ...BASE }, { db: nf })
    ).rejects.toMatchObject({
      code: 'NOT_FOUND'
    });
  });
});
