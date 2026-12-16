import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, traceSpecs } from '../../scripts/spec-trace';

// Built by concatenation so the scanner does not read these planted titles as real tests.
const title = (id: string) => 'i' + 't(' + `'${id}: x', () => {});`;

function plant(opts: { spec: string; test: string; pending?: string }) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  mkdirSync(join(dir, 'docs'));
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'docs/spec.md'), opts.spec);
  writeFileSync(join(dir, 'tests/a.test.ts'), opts.test);
  writeFileSync(join(dir, 'pending.txt'), opts.pending ?? '');
  return {
    docsDir: join(dir, 'docs'),
    testsDir: join(dir, 'tests'),
    pendingFile: join(dir, 'pending.txt')
  };
}

describe('spec-trace', () => {
  it('P0-A4: passes on main', () => {
    expect(traceSpecs(DEFAULTS)).toEqual([]);
  });
  it('P0-A4: fails on a planted untested acceptance id in a built spec', () => {
    const input = plant({
      spec: 'Status: built\n- SPEC-9-01-A1 does a thing\n- SPEC-9-01-A2 does another',
      test: title('SPEC-9-01-A1')
    });
    expect(traceSpecs(input)).toEqual([
      'SPEC-9-01-A2 has no test but spec.md is marked built or verified'
    ]);
  });
  it('P0-A4: fails on a planted untested Phase 0 id that is not pending', () => {
    const input = plant({ spec: '| P0-A99 | x |', test: '' });
    expect(traceSpecs(input)).toEqual(['P0-A99 has no test and is not in TRACE-PENDING.txt']);
  });
  it('fails on a test that names an unknown id', () => {
    const input = plant({ spec: 'nothing', test: title('SPEC-1-01-A9') });
    expect(traceSpecs(input)).toHaveLength(1);
  });
  it('fails on a stale pending entry', () => {
    const input = plant({
      spec: '| P0-A98 | x |',
      test: title('P0-A98'),
      pending: 'P0-A98 T0-X\n'
    });
    expect(traceSpecs(input)).toEqual([
      'pending P0-A98 now has a test: remove it from TRACE-PENDING.txt'
    ]);
  });
  it('passes when a draft spec has no tests yet', () => {
    expect(traceSpecs(plant({ spec: 'Status: draft\nSPEC-9-02-A1 x', test: '' }))).toEqual([]);
  });
});
