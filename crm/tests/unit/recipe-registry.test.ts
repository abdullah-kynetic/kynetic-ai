import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  defaultsFor,
  RECIPE_KEYS,
  recipeFields,
  templateProblem,
  writeSchema
} from '@/server/automations/recipe-registry';

// SPEC-4-S1-03-A1 and A7
describe('recipe registry', () => {
  it('SPEC-4-S1-03-A1: keys equal the seeded automation_templates rows', () => {
    const sql = readFileSync(
      fileURLToPath(new URL('../../drizzle/0012_seed_reference.sql', import.meta.url)),
      'utf8'
    );
    const block = sql.slice(sql.indexOf('INSERT INTO automation_templates'));
    const seeded = [
      ...block.slice(0, block.indexOf('ON CONFLICT')).matchAll(/\('([a-z_]+)',/g)
    ].map((m) => m[1]);
    expect([...RECIPE_KEYS].sort()).toEqual([...seeded].sort());
  });
  it('SPEC-4-S1-03-A1: every schema has defaults that validate', () => {
    for (const key of RECIPE_KEYS) {
      expect(writeSchema(key).safeParse(defaultsFor(key)).success, key).toBe(true);
    }
  });
  it('SPEC-4-S1-03-A7: templates refuse links and unknown merge fields', () => {
    expect(templateProblem('Hi {{firstName}}, this is {{businessName}}.')).toBeNull();
    expect(templateProblem('See https://evil.test')).toBe('links_not_allowed');
    expect(templateProblem('Visit example.com now')).toBe('links_not_allowed');
    expect(templateProblem('Hi {{phone}}')).toBe('unknown_merge_field');
    expect(templateProblem('Hi {{firstName')).toBe('bad_merge_syntax');
    for (const key of RECIPE_KEYS) {
      expect(writeSchema(key).safeParse({ messageTemplate: 'Go to www.x.com' }).success).toBe(
        false
      );
    }
  });
  it('SPEC-4-S1-03 section 10 (T4-A2): the settings form shows every schema field, labelled, with the schema defaults', () => {
    for (const key of RECIPE_KEYS) {
      const fields = recipeFields(key);
      const defaults = defaultsFor(key) as Record<string, unknown>;
      expect(fields.map((f) => f.name).sort(), key).toEqual(Object.keys(defaults).sort());
      for (const f of fields) {
        expect(f.label, `${key}.${f.name}`).not.toBe(f.name);
        expect(f.defaultValue, `${key}.${f.name}`).toEqual(defaults[f.name]);
        if (f.kind === 'number' && f.min !== undefined && f.max !== undefined)
          expect(f.min).toBeLessThanOrEqual(f.max);
      }
    }
  });
});
