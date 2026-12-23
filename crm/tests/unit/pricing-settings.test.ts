import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('SPEC-PR-01 pricing settings source', () => {
  it('SPEC-PR-01-A6 holds no price or percentage constant outside the migration seed', () => {
    const service = read('src/server/agency/pricing.ts');
    const code = service
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    // Allowed numbers are validation bounds (.min/.max) and column plumbing, never a default value.
    expect(code).not.toMatch(/(?:default|DEFAULT)\w*\s*[:=]\s*\d/);
    expect(code).not.toMatch(
      /\b(?:floorPercent|founderPercent|founderSlots|tenXMultiple)\s*[:=]\s*\d/
    );
    expect(read('src/server/db/schema/pricing.ts')).toContain('.default(50)');
    expect(read('drizzle/1420_pricing_settings.sql')).toContain(
      'floor_percent integer NOT NULL DEFAULT 50'
    );
    const page =
      read('src/app/admin/agency/pricing/page.tsx') +
      read('src/app/admin/agency/pricing/actions.ts');
    expect(page).not.toMatch(/(?:=|:)\s*(?:25|30|50|10|15)\b[^.]/);
  });

  it('SPEC-PR-01-A7 the screen is admin-only and wires every setting and system to the service', () => {
    const page = read('src/app/admin/agency/pricing/page.tsx');
    const actions = read('src/app/admin/agency/pricing/actions.ts');
    expect(page).toContain('agencyCaller()');
    for (const name of [
      'floorPercent',
      'ratioCapPercent',
      'founderPercent',
      'founderSlots',
      'extraLocationSetupPercent',
      'extraLocationMonthlyPercent',
      'termDiscount6Percent',
      'termDiscount12Percent',
      'tenXMultiple',
      'founderSlotReturnsOnCancel'
    ]) {
      expect(page).toContain(`'${name}'`);
      expect(actions).toContain(`${name}:`);
    }
    for (const fn of [
      'updatePricingSettings',
      'createCatalogItem',
      'updateCatalogItem',
      'setCatalogItemStatus'
    ])
      expect(actions).toContain(fn);
    expect(actions.match(/agencyCaller\(\)/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
