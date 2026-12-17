import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentEvalCase } from '@/server/agents/eval-runner';
import { AGENT_RECIPES } from '@/server/agents/recipes';

const dir = resolve(__dirname, '../../llm-evals');
const load = (file: string) =>
  JSON.parse(readFileSync(resolve(dir, file), 'utf8')) as AgentEvalCase[];

// Only the reserved test range: 00000000-0000-4000-8000-0000000000xx.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const RESERVED = /^00000000-0000-4000-8000-0{10}[0-9a-f]{2}$/i;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;
const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;

describe('SPEC-4-09 eval fixtures', () => {
  it('SPEC-4-09-A2: every agent recipe has a case set, and its fixtures look nothing like real data', () => {
    for (const recipe of Object.values(AGENT_RECIPES)) {
      const file = resolve(dir, recipe.evalSet.file);
      expect(existsSync(file), recipe.key).toBe(true);
      const text = readFileSync(file, 'utf8');
      const cases = load(recipe.evalSet.file);
      expect(cases.length, recipe.key).toBeGreaterThanOrEqual(5);
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
      for (const id of text.match(UUID) ?? []) expect(id, `${recipe.key} id`).toMatch(RESERVED);
      for (const phone of text.replace(UUID, '').match(PHONE) ?? []) {
        // A price in minor units is a bare number; anything shaped like a phone number fails.
        expect(/[\s().+-]/.test(phone), `${recipe.key} phone ${phone}`).toBe(false);
      }
      for (const email of text.match(EMAIL) ?? []) expect(email).toMatch(/@example\.(com|test)$/);
      for (const c of cases) expect(c.note ?? '', c.id).toMatch(/^Synthetic\./);
    }
  });
});
