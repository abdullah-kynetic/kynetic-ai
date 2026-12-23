import { describe, expect, it } from 'vitest';
import { evaluate, exitCode, parseTable, renderReport } from '../../scripts/phase1-eval-lib';

const table = `
| Row | Must get right | Launch-blocking bar | Good enough bar | Stub check |
|---|---|---|---|---|
| demo-R1 | Sends one text | exactly one | under 60 s | exists: \`tests/unit/a.test.ts\` good: \`tests/unit/g.test.ts\` |
| demo-R2 | Never repeats | one run | same | exists in part: \`tests/unit/b.test.ts\`; to build: second case |
| demo-R3 | Needs consent | denied | readable | to build |
| demo-R4 | Drafts a reply [ai] | on topic | polite | exists: \`tests/unit/ai.test.ts\` |
`;

const pass = { pass: true };
const fail = { pass: false, detail: 'expected 1 got 2' };

describe('phase1-eval', () => {
  it('SPEC-S4-D3-A1 parses rows, test files, AI tags and to-build markers', () => {
    const rows = parseTable('demo', table);
    expect(rows.map((r) => r.id)).toEqual(['demo-R1', 'demo-R2', 'demo-R3', 'demo-R4']);
    expect(rows[0]!.testFiles).toEqual(['tests/unit/a.test.ts']);
    expect(rows[0]!.goodFiles).toEqual(['tests/unit/g.test.ts']);
    expect(rows[1]!.toBuild).toBe(true);
    expect(rows[3]!.ai).toBe(true);
  });

  it('SPEC-S4-D3-A2 a failing test produces a fail row and a failing report', async () => {
    const rows = parseTable('demo', table);
    const res = await evaluate(rows, async () => ({
      'tests/unit/a.test.ts': fail,
      'tests/unit/g.test.ts': pass,
      'tests/unit/b.test.ts': pass,
      'tests/unit/ai.test.ts': pass
    }));
    expect(res[0]!.launch).toBe('fail');
    expect(res[0]!.note).toContain('expected 1 got 2');
    expect(exitCode(res)).toBe(1);
    expect(renderReport(res, { date: '2026-12-23', mode: 'stub' })).toMatch(
      /\| demo-R1 \| Sends one text \| FAIL \|/
    );
  });

  it('SPEC-S4-D3-A3 passing tests pass; to-build rows are unproven, not failed', async () => {
    const rows = parseTable('demo', table);
    const res = await evaluate(rows, async () => ({
      'tests/unit/a.test.ts': pass,
      'tests/unit/g.test.ts': pass,
      'tests/unit/b.test.ts': pass,
      'tests/unit/ai.test.ts': pass
    }));
    expect(res.map((r) => r.launch)).toEqual(['pass', 'unproven', 'unproven', 'pass']);
    expect(res[0]!.good).toBe('pass');
    expect(res[1]!.good).toBe('manual');
    expect(exitCode(res)).toBe(0);
    expect(exitCode(res, true)).toBe(1);
  });

  it('SPEC-S4-D3-A4 an AI step that fails or flakes is flagged cut', async () => {
    const rows = parseTable('demo', table).filter((r) => r.ai);
    let n = 0;
    const flaky = await evaluate(
      rows,
      async () => ({ 'tests/unit/ai.test.ts': ++n === 2 ? fail : pass }),
      3
    );
    expect(flaky[0]!.launch).toBe('cut');
    expect(flaky[0]!.note).toContain('flaky');
    const bad = await evaluate(rows, async () => ({ 'tests/unit/ai.test.ts': fail }), 3);
    expect(bad[0]!.launch).toBe('cut');
    expect(exitCode(bad)).toBe(1);
    expect(renderReport(bad, { date: 'x', mode: 'stub' })).toContain('## Flagged for cutting');
  });

  it('SPEC-S4-D3-A5 an AI row with no test is cut, not shipped', async () => {
    const rows = parseTable('demo', '| ai-R1 | Picks a reply [ai] | a | b | to build |');
    const res = await evaluate(rows, async () => ({}));
    expect(res[0]!.launch).toBe('cut');
  });

  it('SPEC-S4-D3-A6 a runner crash gives error, never a silent pass', async () => {
    const rows = parseTable('demo', table);
    const res = await evaluate(rows, async () => {
      throw new Error('no database');
    });
    expect(res[0]!.launch).toBe('error');
    expect(exitCode(res)).toBe(1);
  });
});
