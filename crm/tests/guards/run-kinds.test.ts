import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveKind } from '@/server/runs/kinds';

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}

describe('SPEC-O1-A9 every withRun kind is registered', () => {
  it('SPEC-O1-A9 literal kinds in src/ resolve in the registry', () => {
    const bad: string[] = [];
    for (const f of walk(join(process.cwd(), 'src'))) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/withRun\(\s*\{[^}]*?kind:\s*'([^']+)'/g)) {
        if (!resolveKind(m[1]!)) bad.push(`${f}: ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('SPEC-O1-A9 an unknown kind does not resolve', () => {
    expect(resolveKind('nope.unknown')).toBeNull();
  });
});
