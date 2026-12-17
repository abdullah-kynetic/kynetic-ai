import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULTS, idsInTitle, testTitles, traceSpecs } from '../../scripts/spec-trace';

// Built by concatenation so the scanner does not read these planted titles as real tests.
const title = (id: string) => 'i' + 't(' + `'${id}: x', () => {});`;

function plant(opts: {
  spec: string;
  test: string;
  pending?: string;
  phasePending?: Record<number, string>;
  testFile?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), 'trace-'));
  mkdirSync(join(dir, 'docs'));
  mkdirSync(join(dir, 'tests'));
  writeFileSync(join(dir, 'docs/spec.md'), opts.spec);
  writeFileSync(join(dir, 'tests', opts.testFile ?? 'a.test.ts'), opts.test);
  writeFileSync(join(dir, 'pending.txt'), opts.pending ?? '');
  for (const [phase, text] of Object.entries(opts.phasePending ?? {})) {
    mkdirSync(join(dir, 'docs/specs', `phase-${phase}`), { recursive: true });
    writeFileSync(join(dir, 'docs/specs', `phase-${phase}`, 'TRACE-PENDING.txt'), text);
  }
  return {
    docsDir: join(dir, 'docs'),
    testsDir: join(dir, 'tests'),
    pendingFile: join(dir, 'pending.txt')
  };
}

// A Phase 1 draft spec with two acceptance rows, written the way real specs write them.
const phaseSpec =
  'Spec id: SPEC-1-99\nPhase: 1\nStatus: draft\n| A1 | unit | x |\n| A2 | unit | y |\n';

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

  it('fails on a planted untested Phase 1 id that is not on the phase pending list', () => {
    const input = plant({ spec: phaseSpec, test: title('SPEC-1-99-A1') });
    expect(traceSpecs(input)).toEqual([
      'SPEC-1-99-A2 has no test and is not in specs/phase-1/TRACE-PENDING.txt'
    ]);
  });
  it('passes when the untested Phase 1 id is pending under its spec', () => {
    const input = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1'),
      phasePending: { 1: '# SPEC-1-99 test spec\nSPEC-1-99-A2 T9-X\n' }
    });
    expect(traceSpecs(input)).toEqual([]);
  });
  it('fails on a phase pending entry that now has a test', () => {
    const input = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1') + title('SPEC-1-99-A2'),
      phasePending: { 1: '# SPEC-1-99\nSPEC-1-99-A2 T9-X\n' }
    });
    expect(traceSpecs(input)).toEqual([
      'pending SPEC-1-99-A2 now has a test (a.test.ts): remove it from specs/phase-1/TRACE-PENDING.txt'
    ]);
  });
  it('fails on a pending entry under another spec, in another phase, or listed twice', () => {
    const misplaced = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1'),
      phasePending: { 1: '# SPEC-1-98\nSPEC-1-99-A2 T9-X\n' }
    });
    expect(traceSpecs(misplaced)).toEqual([
      "pending SPEC-1-99-A2 sits outside its spec's section in specs/phase-1/TRACE-PENDING.txt (line 2)"
    ]);
    const wrongPhase = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1'),
      phasePending: {
        1: '# SPEC-1-99\nSPEC-1-99-A2 T9-X\n',
        2: '# SPEC-1-99\nSPEC-1-99-A2 T9-X\n'
      }
    });
    expect(traceSpecs(wrongPhase)).toEqual([
      'pending SPEC-1-99-A2 in specs/phase-2/TRACE-PENDING.txt is not a Phase 2 acceptance id'
    ]);
    const twice = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1'),
      phasePending: {
        1: '# SPEC-1-99\nSPEC-1-99-A2 T9-X\nSPEC-1-99-A2 T9-X\n'
      }
    });
    expect(traceSpecs(twice)).toEqual([
      'pending SPEC-1-99-A2 is listed twice in specs/phase-1/TRACE-PENDING.txt'
    ]);
  });
  it('counts Playwright spec files and the A<k> shorthand in a title', () => {
    const input = plant({
      spec: phaseSpec,
      test: title('SPEC-1-99-A1 and A2'),
      testFile: 'screen.spec.ts'
    });
    expect(traceSpecs(input)).toEqual([]);
    expect(idsInTitle('SPEC-2-11-A1/A2 and P0-A3, A4')).toEqual([
      'SPEC-2-11-A1',
      'SPEC-2-11-A2',
      'P0-A3',
      'P0-A4'
    ]);
    expect(idsInTitle('A1 alone names nothing')).toEqual([]);
  });
  it('does not count skipped or todo tests', () => {
    const src = ['skip', 'todo'].map((m) => 'i' + `t.${m}('SPEC-1-99-A1 x', () => {});`).join('\n');
    expect(testTitles(src)).toEqual([]);
    expect(testTitles('i' + "t.only('SPEC-1-99-A1 x', () => {});")).toEqual(['SPEC-1-99-A1 x']);
  });
});
