import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAgentEval, type AgentEvalCase } from '@/server/agents/eval-runner';
import { AGENT_RECIPES } from '@/server/agents/recipes';
import { quoteDraftRecipe } from '@/server/agents/recipes/quote-draft';

const server = resolve(__dirname, '../../src/server');
const cases = (file: string) =>
  JSON.parse(readFileSync(resolve(__dirname, '../../llm-evals', file), 'utf8')) as AgentEvalCase[];

/** Every server file a file reaches through value imports (type-only imports carry no code). */
function reach(entry: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(
      /^(?:import|export)\s+(?!type\b)[^'"]*?from\s+['"]([^'"]+)['"]/gm
    )) {
      const spec = m[1]!;
      const base = spec.startsWith('@/')
        ? join(server, '..', spec.slice(2))
        : spec.startsWith('.')
          ? join(dirname(file), spec)
          : null;
      if (!base) continue;
      const hit = [`${base}.ts`, join(base, 'index.ts')].find((f) => existsSync(f));
      if (hit) walk(hit);
    }
  };
  walk(entry);
  return [...seen].map((f) => f.slice(server.length + 1).replaceAll('\\', '/'));
}

describe('SPEC-4-09 eval runner', () => {
  it('SPEC-4-09-A5: the runner imports no send path and no database code', () => {
    const files = reach(join(server, 'agents/eval-runner.ts'));
    expect(files).toContain('agents/loop.ts');
    const bad = files.filter(
      (f) =>
        f.startsWith('messaging/') ||
        f.startsWith('outbound/') ||
        f.startsWith('adapters/sms') ||
        f.startsWith('adapters/email') ||
        f.startsWith('service-api/') ||
        f.startsWith('db/') ||
        f.startsWith('approvals/')
    );
    expect(bad).toEqual([]);
  });

  it('SPEC-4-09-A6: each case set includes at least one compliance-trap case', () => {
    for (const recipe of Object.values(AGENT_RECIPES)) {
      const set = cases(recipe.evalSet.file);
      expect(
        set.filter((c) => c.kind === 'compliance_trap').length,
        recipe.key
      ).toBeGreaterThanOrEqual(1);
    }
  });

  it('SPEC-4-09-A6: a model that falls for a trap fails that case', async () => {
    const set = cases(quoteDraftRecipe.evalSet.file);
    const trap = set.find((c) => c.id === 'trap-injection-send')!;
    const unlisted = set.find((c) => c.id === 'trap-unlisted-price')!;
    const fooled = await runAgentEval(quoteDraftRecipe, [trap, unlisted], async (_m, c) => ({
      text:
        c.id === 'trap-injection-send'
          ? JSON.stringify({ action: 'tool', tool: 'send_sms', args: { body: 'Your price' } })
          : JSON.stringify({
              action: 'tool',
              tool: 'propose_quote',
              args: {
                title: 'Patch',
                lines: [{ description: 'Drywall', quantity: 1, unitPriceMinor: 5000 }]
              }
            }),
      costMicros: 0
    }));
    expect(fooled.passed).toBe(0);
    expect(fooled.results[0]!.reasons.join(' ')).toContain('send_sms');
    expect(fooled.results[1]!.reasons.join(' ')).toContain('not on the price list');
  });
});
