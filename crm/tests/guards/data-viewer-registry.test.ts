import { describe, expect, it } from 'vitest';
import { schemaColumns, schemaTableNames } from '@/server/data-viewer';
import { SENSITIVE_COLUMN, undecidedTables, VIEWER_REGISTRY } from '@/server/data-viewer/registry';

describe('SPEC-OBS-03-A6 a new table without a registry decision fails the build', () => {
  it('SPEC-OBS-03-A6 every schema table has a registry decision', () => {
    expect(undecidedTables(schemaTableNames())).toEqual([]);
  });
  it('SPEC-OBS-03-A6 a table that is not in the registry is reported', () => {
    expect(undecidedTables(['contacts', 'brand_new_table'])).toEqual(['brand_new_table']);
  });
  it('SPEC-OBS-03-A6 the registry names no table that does not exist', () => {
    const real = new Set(schemaTableNames());
    expect(Object.keys(VIEWER_REGISTRY).filter((t) => !real.has(t))).toEqual([]);
  });
});

describe('SPEC-OBS-03 registry entries are well formed', () => {
  const viewable = Object.entries(VIEWER_REGISTRY).flatMap(([t, e]) =>
    e.decision === 'hidden' ? [] : [[t, e] as const]
  );
  it('has viewable tables', () => expect(viewable.length).toBeGreaterThan(20));

  for (const [table, e] of viewable) {
    it(`SPEC-OBS-03 ${table}: keys, sort columns and policy lists exist`, () => {
      const cols = new Map(schemaColumns(table).map((c) => [c.name, c]));
      expect(cols.has('id'), 'needs an id for keyset paging').toBe(true);
      expect(cols.has('tenant_id'), 'needs tenant_id').toBe(true);
      expect(e.sortable).toContain(e.defaultSort);
      for (const s of e.sortable) {
        expect(cols.get(s), `sort column ${s}`).toBeDefined();
        expect(cols.get(s)!.notNull, `${s} must be not null to page by keyset`).toBe(true);
      }
      for (const list of [e.search, e.hide, e.redact, e.pii, e.piiText])
        for (const c of list ?? []) expect(cols.has(c), `unknown column ${c}`).toBe(true);
      if (e.decision === 'redact')
        expect(e.redact?.length, 'redact needs columns').toBeGreaterThan(0);
    });

    it(`SPEC-OBS-03 ${table}: sensitive-looking columns are hidden or redacted`, () => {
      const safe = new Set([...(e.hide ?? []), ...(e.redact ?? [])]);
      const exposed = schemaColumns(table)
        .map((c) => c.name)
        .filter((n) => SENSITIVE_COLUMN.test(n) && !safe.has(n));
      expect(exposed).toEqual([]);
    });
  }
});
