// SPEC-7-10: `bun run scale:test --tenants N --scenario NAME`. The load test for staging or a local
// database. It refuses to start unless every database URL is on SCALE_TEST_ALLOWED_HOSTS,
// PROVIDER_MODE=stub and OUTBOUND_ENABLED=false (A1). It seeds synthetic clients through
// DATABASE_URL_SEED, runs the in-process scenarios, records one scale_test_runs row per scenario, and
// deletes the synthetic clients through the SPEC-7-08 deletion job at the end (A10), also on Ctrl-C.
// Runbook: docs/runbooks/load-test.md. Never point this at production.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';
import { getStorage } from '../src/server/adapters/storage';
import { getDb, getWorkerDb } from '../src/server/db/client';
import { registerLeadProcessor } from '../src/server/leads';
import { checkScaleGuard } from '../src/server/platform/scale-guard';
import {
  cleanupScaleTenants,
  dashboardPassed,
  leadIntakePassed,
  recordScaleRun,
  runDashboardRead,
  runLeadIntake,
  SCALE_SCENARIOS,
  type ScaleScenario
} from '../src/server/platform/scale-run';
import { scaleProviderAudit, seedScaleTenants } from '../src/server/platform/scale-seed';

const args = process.argv.slice(2);
const valueAfter = (flag: string) => {
  const i = args.indexOf(flag);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  return v;
};
const intArg = (flag: string, fallback: number) => {
  const v = valueAfter(flag);
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${flag} must be a whole number`);
  return n;
};

const guard = checkScaleGuard(process.env);
if (!guard.ok) {
  console.error(`Refused (${guard.reason}): ${guard.detail}`);
  process.exit(2);
}
const seedUrl = process.env.DATABASE_URL_SEED;
if (!seedUrl) {
  console.error('Refused: DATABASE_URL_SEED is not set (a role that bypasses row security on staging).');
  process.exit(2);
}

const tenantCount = intArg('--tenants', 5);
const contacts = intArg('--contacts', 20);
const rounds = intArg('--rounds', 3);
const perTenant = intArg('--per-tenant', 5);
const keep = args.includes('--keep');
const memoDir = valueAfter('--memo-dir');
const notes = valueAfter('--notes') ?? null;
const scenarioArg = valueAfter('--scenario') ?? 'all';
const scenarios: ScaleScenario[] =
  scenarioArg === 'all' ? [...SCALE_SCENARIOS] : [scenarioArg as ScaleScenario];
for (const s of scenarios)
  if (!SCALE_SCENARIOS.includes(s)) {
    console.error(`Unknown scenario ${s}. Known: ${SCALE_SCENARIOS.join(', ')}, all.`);
    process.exit(2);
  }

function gitSha(): string {
  if (process.env.GIT_SHA && /^[0-9a-f]{7,40}$/.test(process.env.GIT_SHA)) return process.env.GIT_SHA;
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

const sql = postgres(seedUrl, { max: 2 });
const db = getDb();
const workerDb = getWorkerDb();
let tenants: Awaited<ReturnType<typeof seedScaleTenants>>['tenants'] = [];
let cleaned = false;

async function cleanup() {
  if (cleaned || keep || tenants.length === 0) return;
  cleaned = true;
  const result = await cleanupScaleTenants(tenants, { workerDb, storage: getStorage() });
  console.log(
    `Cleanup: ${result.deleted} synthetic clients deleted${result.failed.length ? `, failed: ${result.failed.join(', ')}` : ''}.`
  );
}

process.on('SIGINT', () => {
  console.log('Stopping; removing synthetic clients first.');
  cleanup()
    .catch((e) => console.error(`Cleanup failed: ${(e as Error).message}`))
    .finally(() => process.exit(130));
});

const sha = gitSha();
const report: Record<string, unknown>[] = [];
try {
  const seeded = await seedScaleTenants(sql, { tenants: tenantCount, contactsPerTenant: contacts });
  tenants = seeded.tenants;
  console.log(`Seeded ${seeded.created} new synthetic clients (${tenants.length} in use).`);
  if (scenarios.includes('lead_intake')) registerLeadProcessor();
  for (const scenario of scenarios) {
    // The gate is checked again before every scenario (section 2).
    const again = checkScaleGuard(process.env);
    if (!again.ok) throw new Error(`Guard failed mid-run: ${again.reason}`);
    const started = Date.now();
    const result =
      scenario === 'dashboard_read'
        ? await runDashboardRead(tenants, { db, rounds })
        : await runLeadIntake(tenants, { db, workerDb, perTenant, runId: `${sha.slice(0, 7)}-${started}` });
    const audit = await scaleProviderAudit(
      sql,
      tenants.map((t) => t.id)
    );
    const passed =
      (result.scenario === 'dashboard_read' ? dashboardPassed(result) : leadIntakePassed(result)) &&
      audit.realProviderRows === 0 &&
      audit.outboundRows === 0;
    const durationSeconds = Math.round((Date.now() - started) / 1000);
    const results = { ...result, providerAudit: audit };
    const id = await recordScaleRun(workerDb, {
      gitSha: sha,
      environment: guard.environment,
      tenantCount: tenants.length,
      scenario,
      durationSeconds,
      results,
      passed,
      notes
    });
    report.push({ id, scenario, passed, durationSeconds, results });
    console.log(JSON.stringify({ id, scenario, passed, durationSeconds, results }));
  }
} finally {
  await cleanup();
  await sql.end();
}

if (memoDir) {
  // The managed-Postgres trigger memo (section 14). Only triggers 3 and 4 can be answered from an
  // in-process run; the rest need the staging host's metrics and the restore drill, so they say so.
  const dash = report.find((r) => r.scenario === 'dashboard_read');
  const p95 = (dash?.results as { latency?: { p95?: number } } | undefined)?.latency?.p95;
  const lines = [
    `# Load-test trigger memo, ${new Date().toISOString().slice(0, 10)}`,
    '',
    `Build ${sha}, ${guard.environment}, ${tenants.length} synthetic clients. Working thresholds; Abdullah confirms or changes them (SPEC-7-10-M1).`,
    '',
    '| Trigger | Answer |',
    '|---|---|',
    '| 1. Real client data and the restore drill fails or takes over 4 hours | Not measured by this run (restore drill) |',
    '| 2. Real client data and an outage lost over 24 hours of data or lasted over 4 hours | Not measured by this run (host history) |',
    `| 3. Dashboard read p95 over 800 ms | ${p95 === undefined ? 'Not run' : p95 > 800 ? `Yes (${p95} ms)` : `No (${p95} ms)`} |`,
    '| 4. Connection waits above 5% of requests | Not measured by this run (needs pg_stat_activity sampling on the staging host) |',
    '| 5. Disk above 70% and full within 90 days | Not measured by this run (host disk) |',
    '| 6. 25 clients and any of 3 to 5 within 20% of its limit | See 3 to 5 |',
    '',
    `Runs: ${report.map((r) => `${r.scenario} ${r.passed ? 'passed' : 'failed'} (${r.id})`).join('; ')}.`,
    ''
  ];
  mkdirSync(memoDir, { recursive: true });
  const file = join(memoDir, `scale-memo-${Date.now()}.md`);
  writeFileSync(file, lines.join('\n'));
  console.log(`Memo written: ${file}`);
}
process.exit(report.every((r) => r.passed) ? 0 : 1);
