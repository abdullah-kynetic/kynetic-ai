// Parsing, grading and report rendering for scripts/phase1-eval.ts (S4-D3).
// Pure functions, no I/O except where a runner is passed in, so tests can drive them.

export type Verdict = 'pass' | 'fail' | 'unproven' | 'error' | 'cut';

export interface Row {
  system: string;
  id: string;
  must: string;
  launch: string;
  good: string;
  stubCell: string;
  /** Row is an AI reasoning step: tagged `[ai]` in the "Must get right" cell. */
  ai: boolean;
  /** Test files that prove the launch-blocking bar. */
  testFiles: string[];
  /** Test files after `good:` that prove the good-enough bar. */
  goodFiles: string[];
  /** The cell says some part of the check still has to be built. */
  toBuild: boolean;
}

export interface FileResult {
  pass: boolean;
  detail?: string;
}
/** Runs the given test files once and returns one result per file. A thrown error means "could not run". */
export type TestRunner = (files: string[]) => Promise<Record<string, FileResult>>;

export interface RowResult {
  row: Row;
  launch: Verdict;
  good: 'pass' | 'fail' | 'manual' | 'unproven';
  note: string;
}

const TEST_FILE = /`([^`]*\.test\.ts)`/g;

export function extractTestFiles(cell: string): string[] {
  const out: string[] = [];
  for (const m of cell.matchAll(TEST_FILE)) if (!out.includes(m[1]!)) out.push(m[1]!);
  return out;
}

export function parseTable(system: string, markdown: string): Row[] {
  const rows: Row[] = [];
  for (const line of markdown.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line
      .slice(1, line.lastIndexOf('|'))
      .split('|')
      .map((c) => c.trim());
    if (cells.length !== 5) continue;
    const [id, must, launch, good, stub] = cells as [string, string, string, string, string];
    if (!/^[a-z0-9-]+-R\d+$/i.test(id)) continue;
    const [launchPart, goodPart = ''] = stub.split(/\bgood:/);
    rows.push({
      system,
      id,
      must: must.replace(/\s*\[ai\]/i, ''),
      launch,
      good,
      stubCell: stub,
      ai: /\[ai\]/i.test(must),
      testFiles: extractTestFiles(launchPart!),
      goodFiles: extractTestFiles(goodPart),
      toBuild: /\bto build\b/i.test(launchPart!)
    });
  }
  return rows;
}

export function gradeRow(row: Row, results: Record<string, FileResult>[], reportedRuns = results.length): RowResult {
  const failed = new Set<string>();
  const missing = new Set<string>();
  const errors: string[] = [];
  for (const run of results) {
    for (const f of row.testFiles) {
      const r = run[f];
      if (!r) missing.add(f);
      else if (!r.pass) failed.add(f);
    }
  }
  let launch: Verdict;
  let note = '';
  if (row.testFiles.length === 0) {
    launch = 'unproven';
    note = 'No test exists yet.';
  } else if (missing.size > 0) {
    launch = 'error';
    note = `Test file not found or not run: ${[...missing].join(', ')}`;
  } else if (failed.size > 0) {
    launch = 'fail';
    note = `Failing: ${[...failed].join(', ')}`;
    for (const run of results) for (const f of failed) if (run[f]?.detail) errors.push(run[f]!.detail!);
    if (errors[0]) note += ` (${errors[0]!.slice(0, 160)})`;
  } else if (row.toBuild) {
    launch = 'unproven';
    note = `Existing tests pass, but part of the check is still to build.`;
  } else {
    launch = 'pass';
  }
  // AI rule: an AI step that cannot pass its launch-blocking bar reliably is cut, not shipped.
  if (row.ai) {
    const flaky = failed.size > 0 && results.some((run) => row.testFiles.every((f) => run[f]?.pass));
    if (launch === 'fail' || launch === 'unproven' || launch === 'error' || flaky) {
      note = `AI step: ${launch === 'pass' ? 'unreliable' : launch}${flaky ? ' (flaky across ' + reportedRuns + ' runs)' : ''}. ${note}`.trim();
      launch = 'cut';
    }
  }
  let good: RowResult['good'] = 'manual';
  if (row.goodFiles.length) {
    const bad = results.some((run) => row.goodFiles.some((f) => !run[f]));
    const fail = results.some((run) => row.goodFiles.some((f) => run[f] && !run[f]!.pass));
    good = bad ? 'unproven' : fail ? 'fail' : 'pass';
  }
  return { row, launch, good, note };
}

export async function evaluate(rows: Row[], run: TestRunner, aiRepeats = 3): Promise<RowResult[]> {
  const normal = [...new Set(rows.flatMap((r) => [...r.testFiles, ...r.goodFiles]))];
  let base: Record<string, FileResult> = {};
  let runError = '';
  try {
    base = normal.length ? await run(normal) : {};
  } catch (e) {
    runError = e instanceof Error ? e.message : String(e);
  }
  const aiFiles = [...new Set(rows.filter((r) => r.ai).flatMap((r) => [...r.testFiles, ...r.goodFiles]))];
  const extra: Record<string, FileResult>[] = [];
  if (!runError && aiFiles.length) {
    for (let i = 1; i < aiRepeats; i++) extra.push(await run(aiFiles));
  }
  return rows.map((row) => {
    if (runError && (row.testFiles.length || row.goodFiles.length)) {
      return { row, launch: 'error' as Verdict, good: 'unproven' as const, note: `Runner failed: ${runError.slice(0, 200)}` };
    }
    const runs = row.ai ? [base, ...extra] : [base];
    return gradeRow(row, runs);
  });
}

const ICON: Record<Verdict, string> = { pass: 'PASS', fail: 'FAIL', unproven: 'UNPROVEN', error: 'ERROR', cut: 'CUT' };

export function summarize(results: RowResult[]) {
  const count = (v: Verdict) => results.filter((r) => r.launch === v).length;
  return {
    total: results.length,
    pass: count('pass'),
    fail: count('fail'),
    unproven: count('unproven'),
    error: count('error'),
    cut: count('cut')
  };
}

export function renderReport(results: RowResult[], meta: { date: string; mode: string }): string {
  const s = summarize(results);
  const lines: string[] = [
    '# Phase 1 eval report',
    '',
    `Generated by \`crm/scripts/phase1-eval.ts\` on ${meta.date}. ${meta.mode}. Nothing is sent. Do not edit by hand; re-run the script.`,
    '',
    `**Result:** ${s.pass} pass, ${s.fail} fail, ${s.cut} cut, ${s.error} error, ${s.unproven} unproven, of ${s.total} rows.`,
    '',
    'Launch bar = the launch-blocking bar, checked by the named stub tests. Good-enough bar is machine-checked only when a row names a `good:` test; otherwise it shows `manual`. UNPROVEN means no test (or only part of one) exists yet; it is not a failure. CUT means an AI step could not pass its launch bar reliably and must not ship.',
    ''
  ];
  const cuts = results.filter((r) => r.launch === 'cut');
  const fails = results.filter((r) => r.launch === 'fail' || r.launch === 'error');
  if (cuts.length) {
    lines.push('## Flagged for cutting', '');
    for (const r of cuts) lines.push(`- **${r.row.id}** (${r.row.system}): ${r.row.must}. ${r.note}`);
    lines.push('');
  }
  if (fails.length) {
    lines.push('## Failures', '');
    for (const r of fails) lines.push(`- **${r.row.id}** (${r.row.system}): ${r.row.must}. ${r.note}`);
    lines.push('');
  }
  const systems = [...new Set(results.map((r) => r.row.system))];
  for (const sys of systems) {
    lines.push(`## ${sys}`, '', '| Row | Must get right | Launch bar | Good-enough bar | Note |', '|---|---|---|---|---|');
    for (const r of results.filter((x) => x.row.system === sys)) {
      lines.push(`| ${r.row.id} | ${r.row.must} | ${ICON[r.launch]} | ${r.good} | ${r.note.replace(/\|/g, '/')} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function exitCode(results: RowResult[], strict = false): number {
  const s = summarize(results);
  if (s.fail || s.error || s.cut) return 1;
  if (strict && s.unproven) return 1;
  return 0;
}
