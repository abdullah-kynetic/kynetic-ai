// Runs the checks named in docs/phase1-tests/*.md against stub mode and writes docs/phase1-tests/REPORT.md (S4-D3).
//   bun scripts/phase1-eval.ts            run, write the report, exit 1 on any fail, error or cut
//   bun scripts/phase1-eval.ts --strict   also exit 1 when a row is still unproven
//   bun scripts/phase1-eval.ts --ai-repeats 5   times an [ai] row's tests run (default 3)
// Forces PROVIDER_MODE=stub and OUTBOUND_ENABLED=false. Integration tests need TEST_DATABASE_ADMIN_URL.
import { readdirSync, readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, basename } from 'node:path';
import { evaluate, exitCode, parseTable, renderReport, type FileResult, type Row } from './phase1-eval-lib';

const crmDir = new URL('..', import.meta.url).pathname;
const tablesDir = join(crmDir, '..', 'docs', 'phase1-tests');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const repeatsArg = args.indexOf('--ai-repeats');
const aiRepeats = repeatsArg >= 0 ? Math.max(1, Number(args[repeatsArg + 1]) || 3) : 3;

function resolveFile(name: string): string | undefined {
  const direct = join(crmDir, name);
  if (name.includes('/') && existsSync(direct)) return name;
  for (const dir of ['tests/unit', 'tests/integration', 'tests/flow', 'tests/guards', 'tests/guards/db']) {
    if (existsSync(join(crmDir, dir, basename(name)))) return `${dir}/${basename(name)}`;
  }
  return undefined;
}

const isIntegration = (f: string) => /^tests\/(integration|flow|guards\/db)\//.test(f);

function runVitest(files: string[], config?: string): Record<string, FileResult> {
  const out: Record<string, FileResult> = {};
  if (!files.length) return out;
  const dir = mkdtempSync(join(tmpdir(), 'phase1-eval-'));
  const outFile = join(dir, 'out.json');
  const cmdArgs = ['x', 'vitest', 'run', ...(config ? ['--config', config] : []), '--reporter=json', `--outputFile=${outFile}`, ...files];
  const res = spawnSync('bun', cmdArgs, {
    cwd: crmDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, PROVIDER_MODE: 'stub', OUTBOUND_ENABLED: 'false' }
  });
  if (!existsSync(outFile)) throw new Error(`vitest produced no JSON: ${(res.stderr ?? '').slice(-300)}`);
  const text = readFileSync(outFile, 'utf8');
  rmSync(dir, { recursive: true, force: true });
  const json = JSON.parse(text) as {
    testResults: { name: string; status: string; message?: string; assertionResults?: { status: string; failureMessages?: string[] }[] }[];
  };
  for (const t of json.testResults) {
    const rel = t.name.slice(t.name.indexOf('tests/'));
    const failedCase = t.assertionResults?.find((a) => a.status === 'failed');
    out[rel] = {
      pass: t.status === 'passed',
      detail: t.status === 'passed' ? undefined : (failedCase?.failureMessages?.[0] ?? t.message ?? 'failed').split('\n')[0]
    };
  }
  return out;
}

const rows: Row[] = readdirSync(tablesDir)
  .filter((f) => f.endsWith('.md') && !['README.md', 'REPORT.md'].includes(f))
  .sort()
  .flatMap((f) => parseTable(f.replace(/\.md$/, ''), readFileSync(join(tablesDir, f), 'utf8')));

// Rewrite bare file names to their real path; unknown names stay as-is and grade as "not found".
for (const r of rows) {
  r.testFiles = r.testFiles.map((f) => resolveFile(f) ?? f);
  r.goodFiles = r.goodFiles.map((f) => resolveFile(f) ?? f);
}

const results = await evaluate(
  rows,
  async (files) => {
    const known = files.filter((f) => existsSync(join(crmDir, f)));
    const unit = known.filter((f) => !isIntegration(f));
    const integ = known.filter(isIntegration);
    const out = runVitest(unit);
    if (integ.length) {
      if (!process.env.TEST_DATABASE_ADMIN_URL) throw new Error('integration tests need TEST_DATABASE_ADMIN_URL (a Postgres admin URL)');
      Object.assign(out, runVitest(integ, 'vitest.integration.config.ts'));
    }
    return out;
  },
  aiRepeats
);

const report = renderReport(results, {
  date: new Date().toISOString().slice(0, 10),
  mode: 'PROVIDER_MODE=stub, OUTBOUND_ENABLED=false'
});
writeFileSync(join(tablesDir, 'REPORT.md'), report);
const code = exitCode(results, strict);
console.log(report.split('\n').slice(0, 8).join('\n'));
process.exit(code);
