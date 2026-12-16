// P0-04. Links acceptance ids to test titles. Usage: bun scripts/spec-trace.ts
// Fails when (1) a test names an id no spec defines, (2) a spec marked built or verified has an
// acceptance id with no test, (3) a Phase 0 id (P0-A<k>) has no test and is not listed in
// docs/saas/TRACE-PENDING.txt, or (4) a pending entry is stale (it now has a test, or names no id).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ID = /\b(?:SPEC-\d-\d+-A\d+|P0-A\d+)\b/g;

function files(dir: string, test: (p: string) => boolean): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (n === 'node_modules' || n === '.next') return [];
    return statSync(p).isDirectory() ? files(p, test) : test(p) ? [p] : [];
  });
}

export type TraceInput = { docsDir: string; testsDir: string; pendingFile: string };

export function traceSpecs({ docsDir, testsDir, pendingFile }: TraceInput): string[] {
  const problems: string[] = [];
  const defined = new Set<string>();
  const builtIds = new Map<string, string>();
  for (const f of files(docsDir, (p) => p.endsWith('.md'))) {
    const text = readFileSync(f, 'utf8');
    const ids = text.match(ID) ?? [];
    for (const id of ids) defined.add(id);
    if (/Status:\s*(built|verified)\b/i.test(text)) {
      for (const id of ids) builtIds.set(id, relative(docsDir, f));
    }
  }
  const tested = new Set<string>();
  for (const f of files(testsDir, (p) => /\.test\.ts$/.test(p))) {
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      if (!/\b(?:it|test|describe)\(\s*['"`]/.test(line)) continue;
      for (const id of line.match(ID) ?? []) {
        tested.add(id);
        if (!defined.has(id)) problems.push(`test names unknown id ${id} (${relative(testsDir, f)})`);
      }
    }
  }
  const pending = new Set(
    existsSync(pendingFile)
      ? readFileSync(pendingFile, 'utf8')
          .split('\n')
          .map((l) => l.trim().split(/\s+/)[0])
          .filter((l) => l && !l.startsWith('#'))
      : []
  );
  for (const [id, spec] of builtIds) {
    if (!tested.has(id)) problems.push(`${id} has no test but ${spec} is marked built or verified`);
  }
  for (const id of defined) {
    if (id.startsWith('P0-A') && !tested.has(id) && !pending.has(id)) {
      problems.push(`${id} has no test and is not in TRACE-PENDING.txt`);
    }
  }
  for (const id of pending) {
    if (!defined.has(id)) problems.push(`pending ${id} is not defined in any spec`);
    else if (tested.has(id)) problems.push(`pending ${id} now has a test: remove it from TRACE-PENDING.txt`);
  }
  return problems;
}

export const DEFAULTS: TraceInput = {
  docsDir: resolve(__dirname, '../../docs/saas'),
  testsDir: resolve(__dirname, '../tests'),
  pendingFile: resolve(__dirname, '../../docs/saas/TRACE-PENDING.txt')
};

if (import.meta.main) {
  const problems = traceSpecs(DEFAULTS);
  for (const p of problems) console.error(`spec-trace: ${p}`);
  console.log(problems.length ? `spec-trace: ${problems.length} problem(s)` : 'spec-trace: ok');
  process.exit(problems.length ? 1 : 0);
}
