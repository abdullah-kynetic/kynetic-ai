// Runs the whole demo flow once, locally, on a throwaway test database: scan import, brand pull, queue,
// automatic brand check, build, outputs. It sends nothing and contacts no business (public reads only).
// The database is left in place (for screenshots) and its URLs are written to --state.
//
//   TEST_DATABASE_ADMIN_URL=postgres://postgres:postgres@localhost:5432/postgres \
//   bun scripts/demo-generator/sample-run.ts --scan <scan.json> --exclude "EFS" --state /tmp/sample-run.json
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { readFileSync } from 'node:fs';
import { createDb } from '../../src/server/db/client';
import { fetchLogoDataUri, pullBrand } from '../../src/server/demo-generator/brand-pull';
import { claudePrintRunner, type ClaudeRunner } from '../../src/server/demo-generator/claude-runner';
import { cardsFromScanJson } from '../../src/server/demo-generator/problem-card';
import * as store from '../../src/server/demo-generator/store';
import { defaultDeps, processJob, type ClaimedJob, type PortalApi } from '../../src/server/demo-generator/worker-core';
import { shareKey } from '../../src/server/demo-generator/share';
import { withPlatform, withSystem } from '../../src/server/tenancy';
import { createTestDatabase } from '../../tests/helpers/db';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const scanPath = arg('scan');
if (!scanPath) throw new Error('--scan <scan.json> is required');
const exclude = new RegExp(arg('exclude', '^$')!, 'i');
const statePath = arg('state', '/tmp/sample-run.json')!;
const workDir = arg('work', '/tmp/sample-run-work')!;

const cards = cardsFromScanJson(JSON.parse(readFileSync(scanPath, 'utf8')));
const pick = cards.find((c) => !c.skipReason && (c.mainStrength === 'Strong' || c.mainStrength === 'Medium') && !exclude.test(c.name));
if (!pick) throw new Error('No buildable business with Strong or Medium evidence in this scan.');
console.warn(`Picked rank ${pick.rank} (batch ${pick.batch}): ${pick.name}, main ${pick.mainProblem} (${pick.mainStrength}), second ${pick.secondProblem ?? 'none'}`);

const brand = await pullBrand(pick.name, pick.website);
const logo = brand.logoUrl ? await fetchLogoDataUri(brand.logoUrl.value) : null;
console.warn(`Brand pull: ${brand.usedFallbackColors ? 'FALLBACK colors' : 'site colors'}, logo ${logo ? 'downloaded' : 'not found'}, notes: ${brand.notes.join(' | ') || 'none'}`);

const tdb = await createTestDatabase();
const app = createDb(tdb.app);
const worker = createDb(tdb.worker);
const admin = '11111111-1111-4111-8111-111111111111';
const demo = await withPlatform({ userId: admin, role: 'admin' }, (tx) => store.createDemo(tx, { card: pick, brand, logoDataUri: logo, isSample: false }), { db: app });
console.warn(`Queued ${demo.slug}`);

const system = <T>(fn: Parameters<typeof withSystem<T>>[0]) => withSystem(fn, { db: worker });
const claimed = await system((tx) => store.claimNext(tx, 'sample-run'));
if (!claimed) throw new Error('Nothing to claim');
const job: ClaimedJob = {
  job: { id: claimed.job.id, attempt: claimed.job.attempts },
  demo: {
    id: claimed.demo.id,
    slug: claimed.demo.slug,
    businessName: claimed.demo.businessName,
    websiteUrl: claimed.demo.websiteUrl,
    mainProblem: claimed.demo.mainProblem,
    customValues: claimed.demo.customValues,
    problemCard: claimed.demo.problemCard,
    buildBrief: claimed.demo.buildBrief
  }
};
const api: PortalApi = async (action, body) => {
  const id = String(body.jobId);
  if (action === 'brand-check') return { ok: true, proceed: (await system((tx) => store.reportBrandCheck(tx, id, body as never))).proceed };
  if (action === 'outputs') { await system((tx) => store.completeJob(tx, id, body.outputs, String(body.log ?? ''))); return { ok: true }; }
  if (action === 'limit') { await system((tx) => store.reportLimit(tx, id, (body.resetAt as string | null) ?? null)); return { ok: true }; }
  if (action === 'fail') { await system((tx) => store.failJob(tx, id, String(body.error))); return { ok: true }; }
  return { ok: true };
};

await mkdir(workDir, { recursive: true });
const probe = await claudePrintRunner('Reply with the single word OK.', { cwd: workDir, timeoutMs: 90_000 });
const claude: ClaudeRunner | null = probe.ok ? claudePrintRunner : null;
console.warn(`claude -p: ${probe.ok ? 'available and logged in' : `NOT available (${probe.kind}: ${probe.message.slice(0, 120)})`}`);
const out = await processJob(job, defaultDeps(api, claude, workDir));
console.warn(`Worker result: ${out.result}`);
for (const l of out.log) console.warn(`  - ${l}`);

await mkdir(dirname(statePath), { recursive: true });
await writeFile(
  statePath,
  JSON.stringify({ database: tdb.name, urls: tdb.urls, authUrl: tdb.authUrl, shareKey: shareKey(claimed.demo.slug, claimed.demo.shareToken), demoId: claimed.demo.id, result: out.result, claudeAvailable: probe.ok, log: out.log, probe: probe.ok ? 'ok' : probe.message.slice(0, 200) }, null, 2)
);
process.exit(out.result === 'done' ? 0 : 1);
