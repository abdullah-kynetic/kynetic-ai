import net from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type postgres from 'postgres';
import { ensureShopFields } from '@/server/db/seed/shop-fields';
import { AUTO_BODY_FIELDS } from '@/server/shop/custom-fields';

/**
 * Offline tests for the shop custom-field setup command. No database and no network: `ensureShopFields`
 * runs against an in-memory fake of the `postgres` tagged-template client, with synthetic tenants only.
 * Any outbound fetch or socket connection fails the test.
 */

type FieldRow = {
  tenant_id: string;
  entity: string;
  key: string;
  label: string;
  type: string;
  options: unknown;
  show_in_table: boolean;
  filterable: boolean;
  importable: boolean;
  position: number;
};

class FakeDb {
  tenants = new Map<string, string>(); // slug -> id
  modules: { tenant_id: string; module_key: string; enabled: boolean }[] = [];
  fields: FieldRow[] = [];
  writes = 0;
  begins = 0;
  unknownQueries: string[] = [];

  private run(text: string, v: unknown[]): unknown[] {
    const q = text.replace(/\s+/g, ' ').trim().toLowerCase();
    if (q.startsWith('select id from tenants where slug')) {
      const id = this.tenants.get(v[0] as string);
      return id ? [{ id }] : [];
    }
    if (q.startsWith('select enabled from tenant_modules')) {
      const m = this.modules.find((x) => x.tenant_id === v[0] && x.module_key === 'shop_ops');
      return m ? [{ enabled: m.enabled }] : [];
    }
    if (q.startsWith('select key from custom_field_defs')) {
      return this.fields.filter((f) => f.tenant_id === v[0] && f.entity === 'deal').map((f) => ({ key: f.key }));
    }
    if (q.startsWith('select coalesce(max(position)')) {
      const ps = this.fields.filter((f) => f.tenant_id === v[0] && f.entity === 'deal').map((f) => f.position);
      return [{ next: ps.length ? Math.max(...ps) + 1 : 0 }];
    }
    if (q.startsWith('insert into custom_field_defs')) {
      this.writes++;
      const [tenant_id, key, label, type, options, show_in_table, filterable, position] = [
        v[0], v[1], v[2], v[3], v[4], v[5], v[6], v[7]
      ] as [string, string, string, string, unknown, boolean, boolean, number];
      // on conflict (tenant_id, entity, key) do nothing
      if (!this.fields.some((f) => f.tenant_id === tenant_id && f.entity === 'deal' && f.key === key)) {
        this.fields.push({
          tenant_id, entity: 'deal', key, label, type, options,
          show_in_table, filterable, importable: true, position
        });
      }
      return [];
    }
    this.unknownQueries.push(q);
    throw new Error(`FakeDb: unexpected query: ${q}`);
  }

  sql(): postgres.Sql {
    const tag = (strings: TemplateStringsArray, ...values: unknown[]) =>
      Promise.resolve(this.run(strings.join('?'), values));
    const tx = Object.assign(tag, { json: (x: unknown) => x });
    const sql = Object.assign(tag, {
      json: tx.json,
      begin: async (fn: (t: typeof tx) => Promise<unknown>) => {
        this.begins++;
        return fn(tx);
      }
    });
    return sql as unknown as postgres.Sql;
  }

  addTenant(slug: string, id: string, shopOps?: boolean) {
    this.tenants.set(slug, id);
    if (shopOps !== undefined) this.modules.push({ tenant_id: id, module_key: 'shop_ops', enabled: shopOps });
  }
  count(id: string) {
    return this.fields.filter((f) => f.tenant_id === id).length;
  }
}

const networkCalls: string[] = [];
const realConnect = net.Socket.prototype.connect;
beforeAll(() => {
  vi.stubGlobal('fetch', (...a: unknown[]) => {
    networkCalls.push(`fetch ${String(a[0])}`);
    throw new Error('network blocked: fetch');
  });
  net.Socket.prototype.connect = function (...a: unknown[]) {
    networkCalls.push('socket.connect');
    throw new Error('network blocked: socket');
  } as typeof net.Socket.prototype.connect;
});
afterAll(() => {
  net.Socket.prototype.connect = realConnect;
  vi.unstubAllGlobals();
});
afterEach(() => expect(networkCalls).toEqual([]));

let db: FakeDb;
beforeEach(() => {
  db = new FakeDb();
});
const T = '00000000-0000-4000-8000-0000000000aa';
const allKeys = AUTO_BODY_FIELDS.map((f) => f.key);

describe('ensureShopFields (offline)', () => {
  it('default run (no apply) reports missing fields and writes nothing', async () => {
    db.addTenant('synthetic-shop', T, true);
    const r = await ensureShopFields(db.sql(), { slug: 'synthetic-shop' });
    expect(r).toEqual({ slug: 'synthetic-shop', status: 'planned', missing: allKeys, existing: [] });
    expect(db.writes).toBe(0);
    expect(db.begins).toBe(0);
    expect(db.count(T)).toBe(0);
  });

  it('apply twice creates each field exactly once', async () => {
    db.addTenant('synthetic-shop', T, true);
    const first = await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(first.status).toBe('applied');
    expect(first.missing).toEqual(allKeys);
    expect(db.count(T)).toBe(AUTO_BODY_FIELDS.length);
    const second = await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(second.missing).toEqual([]);
    expect(second.existing).toEqual(allKeys);
    expect(db.count(T)).toBe(AUTO_BODY_FIELDS.length);
    expect(new Set(db.fields.map((f) => f.key)).size).toBe(AUTO_BODY_FIELDS.length);
    expect(db.writes).toBe(AUTO_BODY_FIELDS.length);
  });

  it('writes positions in order, options as given, and importable true', async () => {
    db.addTenant('synthetic-shop', T, true);
    await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(db.fields.map((f) => f.position)).toEqual(allKeys.map((_, i) => i));
    expect(db.fields.every((f) => f.importable)).toBe(true);
    expect(db.fields.find((f) => f.key === 'payment_type')!.options).toEqual(['Out-of-pocket', 'Insurance']);
  });

  it('appends after existing positions when other deal fields exist', async () => {
    db.addTenant('synthetic-shop', T, true);
    db.fields.push({
      tenant_id: T, entity: 'deal', key: 'custom_x', label: 'X', type: 'text', options: [],
      show_in_table: false, filterable: false, importable: true, position: 4
    });
    await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    const added = db.fields.filter((f) => f.key !== 'custom_x').map((f) => f.position);
    expect(added[0]).toBe(5);
  });

  it('unknown tenant: no-tenant, no writes, even with apply', async () => {
    db.addTenant('synthetic-shop', T, true);
    for (const apply of [false, true]) {
      const r = await ensureShopFields(db.sql(), { slug: 'does-not-exist', apply });
      expect(r).toEqual({ slug: 'does-not-exist', status: 'no-tenant', missing: [], existing: [] });
    }
    expect(db.writes).toBe(0);
    expect(db.fields).toEqual([]);
  });

  it('default slug is aa-auto-body-shop', async () => {
    const r = await ensureShopFields(db.sql());
    expect(r.slug).toBe('aa-auto-body-shop');
    expect(r.status).toBe('no-tenant');
  });

  it('module off or never enabled: no-module, no writes', async () => {
    db.addTenant('off-shop', '00000000-0000-4000-8000-0000000000bb', false);
    db.addTenant('no-row-shop', '00000000-0000-4000-8000-0000000000cc');
    for (const slug of ['off-shop', 'no-row-shop']) {
      for (const apply of [false, true]) {
        expect((await ensureShopFields(db.sql(), { slug, apply })).status).toBe('no-module');
      }
    }
    expect(db.writes).toBe(0);
    expect(db.fields).toEqual([]);
  });

  it('a field the client renamed (or edited) is left unchanged and not duplicated', async () => {
    db.addTenant('synthetic-shop', T, true);
    await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    const yr = db.fields.find((f) => f.key === 'vehicle_year')!;
    yr.label = 'Car year';
    yr.show_in_table = false;
    const before = JSON.stringify(db.fields);
    const dry = await ensureShopFields(db.sql(), { slug: 'synthetic-shop' });
    expect(dry.missing).toEqual([]);
    expect(dry.existing).toContain('vehicle_year');
    const again = await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(again.missing).toEqual([]);
    expect(JSON.stringify(db.fields)).toBe(before);
    expect(db.fields.find((f) => f.key === 'vehicle_year')!.label).toBe('Car year');
  });

  it('only creates the fields that are missing and leaves the rest', async () => {
    db.addTenant('synthetic-shop', T, true);
    db.fields.push({
      tenant_id: T, entity: 'deal', key: 'vehicle_make', label: 'Make (renamed)', type: 'text',
      options: [], show_in_table: false, filterable: false, importable: true, position: 0
    });
    const r = await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(r.existing).toEqual(['vehicle_make']);
    expect(r.missing).toEqual(allKeys.filter((k) => k !== 'vehicle_make'));
    expect(db.count(T)).toBe(AUTO_BODY_FIELDS.length);
    expect(db.fields.find((f) => f.key === 'vehicle_make')!.label).toBe('Make (renamed)');
  });

  it('does not touch another tenant', async () => {
    const O = '00000000-0000-4000-8000-0000000000dd';
    db.addTenant('synthetic-shop', T, true);
    db.addTenant('other-shop', O, true);
    await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(db.count(O)).toBe(0);
    const r = await ensureShopFields(db.sql(), { slug: 'other-shop' });
    expect(r.missing).toEqual(allKeys);
  });

  it('the fake rejects unexpected queries, so a changed command shape fails loudly', async () => {
    db.addTenant('synthetic-shop', T, true);
    await ensureShopFields(db.sql(), { slug: 'synthetic-shop', apply: true });
    expect(db.unknownQueries).toEqual([]);
  });
});
