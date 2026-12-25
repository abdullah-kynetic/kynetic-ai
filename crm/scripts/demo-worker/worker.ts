// Demo build worker (Option A): runs on the Oracle T3 server, polls the portal queue, runs claude -p on
// the subscription login in a separate workspace, and posts outputs back. NOT installed and NOT started
// as a service by the repo. See scripts/demo-worker/README.md.
//
// Environment (read here only; never written to disk or printed):
//   DEMO_PORTAL_URL     base address of the portal, for example https://portal.kyneticai.com
//   DEMO_WORKER_TOKEN   bearer token, the same value as DEMO_WORKER_TOKEN on the portal
//   DEMO_WORKSPACE      folder for screenshots and scratch files (default ~/demo-workspace)
//   DEMO_WORKER_ONCE    set to 1 to handle at most one job and exit
//
// This file may read process.env: it is a standalone script, not part of the portal runtime.
import { mkdir } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { claudePrintRunner, type ClaudeRunner } from '../../src/server/demo-generator/claude-runner';
import { defaultDeps, processJob, type ClaimedJob, type PortalApi } from '../../src/server/demo-generator/worker-core';

const base = process.env.DEMO_PORTAL_URL?.replace(/\/$/, '');
const token = process.env.DEMO_WORKER_TOKEN;
if (!base || !token) {
  console.error('DEMO_PORTAL_URL and DEMO_WORKER_TOKEN must be set.');
  process.exit(1);
}
const workspace = process.env.DEMO_WORKSPACE ?? join(homedir(), 'demo-workspace');
const name = `t3-${hostname()}`;

async function post(action: string, body: Record<string, unknown>) {
  const res = await fetch(`${base}/api/demo-worker/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${action} answered ${res.status}: ${String(json.error ?? '')}`);
  return json;
}

/** claude -p is used only when it starts and is logged in; otherwise the deterministic build runs. */
async function pickClaude(): Promise<ClaudeRunner | null> {
  const probe = await claudePrintRunner('Reply with the single word OK.', { cwd: workspace, timeoutMs: 60_000 });
  return probe.ok || probe.kind === 'usage_limit' ? claudePrintRunner : null;
}

async function main() {
  await mkdir(workspace, { recursive: true });
  const once = process.env.DEMO_WORKER_ONCE === '1';
  const claude = await pickClaude();
  console.warn(`worker ${name} started. claude -p ${claude ? 'available' : 'not available (deterministic builds only)'}.`);
  for (;;) {
    const claim = (await post('claim', { worker: name })) as { claimed: boolean } & Partial<ClaimedJob>;
    if (claim.claimed && claim.job && claim.demo) {
      const dir = join(workspace, claim.demo.slug);
      await mkdir(dir, { recursive: true });
      const api: PortalApi = (action, body) => post(action, body) as Promise<{ ok: boolean; proceed?: boolean }>;
      const beat = setInterval(() => void post('heartbeat', { jobId: claim.job!.id }).catch(() => undefined), 60_000);
      try {
        const out = await processJob(claim as ClaimedJob, defaultDeps(api, claude, dir));
        console.warn(`${claim.demo.slug}: ${out.result}`);
      } finally {
        clearInterval(beat);
      }
      if (once) return;
      continue;
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

await main();
