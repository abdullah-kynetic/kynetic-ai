// Provider smoke harness shared guard (P0-10). Built in Phase 0, never run in Phase 0.
// Rules: never in CI, never without an explicit named yes, credentials come only from the caller's
// shell (never from a file in the repo), and the default checks are read-only. A step that sends
// anything also needs SMOKE_ALLOW_SEND=1 and a test recipient. Results go to stdout as a table and
// to smoke-results/<provider>-<timestamp>.json, which is git-ignored.
import { mkdirSync, writeFileSync } from 'node:fs';

export type StepResult = {
  step: string;
  status: 'pass' | 'fail' | 'skipped';
  detail: string;
};

export function requireYes(provider: string): void {
  if (process.env.CI) {
    console.error(`smoke:${provider} refuses to run in CI.`);
    process.exit(2);
  }
  const yes = process.env.SMOKE_YES ?? '';
  if (!/^\S+ \d{4}-\d{2}-\d{2}$/.test(yes)) {
    console.error(
      `smoke:${provider} needs SMOKE_YES="<who said yes> <YYYY-MM-DD>" naming the approval. Nothing was called.`
    );
    process.exit(2);
  }
}

export function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Set it in your own shell with a TEST credential. Nothing was called.`);
    process.exit(2);
  }
  return v;
}

export const sendAllowed = (): boolean => process.env.SMOKE_ALLOW_SEND === '1';

/** Runs one step, converting a thrown error into a failed row. Never records response bodies, only status. */
export async function step(
  results: StepResult[],
  name: string,
  fn: () => Promise<string>
): Promise<void> {
  try {
    results.push({ step: name, status: 'pass', detail: await fn() });
  } catch (e) {
    results.push({ step: name, status: 'fail', detail: e instanceof Error ? e.message : 'error' });
  }
}

export function skip(results: StepResult[], name: string, why: string): void {
  results.push({ step: name, status: 'skipped', detail: why });
}

export async function get(url: string, headers: Record<string, string>): Promise<string> {
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return `HTTP ${res.status}`;
}

export function finish(provider: string, results: StepResult[]): never {
  console.table(results);
  mkdirSync('smoke-results', { recursive: true });
  const file = `smoke-results/${provider}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  writeFileSync(file, JSON.stringify({ provider, at: new Date().toISOString(), results }, null, 2));
  console.log(`Wrote ${file}`);
  process.exit(results.some((r) => r.status === 'fail') ? 1 : 0);
}
