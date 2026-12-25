import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPublicUrl } from '../demo-generator/brand-pull';
import { evidence, normUrl, today } from './passive';
import type { CollectorResult } from './types';

// Whole-site Lighthouse scan with Unlighthouse (github.com/harlan-zw/unlighthouse, MIT). PageSpeed only
// checks the home page; this runs Lighthouse on up to `maxPages` pages of the same public site. It is OFF by
// default (PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED). It runs locally with a pinned npx version, needs Chrome, and
// reports "skipped" when Chrome or the tool is missing so the scan carries on. Passive rule: it loads pages
// and reads scores, nothing more (no form is submitted, nothing is clicked, nobody logs in).

export const UNLIGHTHOUSE_VERSION = '0.20.0';
export const DEFAULT_MAX_PAGES = 10;
export const HARD_MAX_PAGES = 25;

export type UnlighthousePage = {
  path: string;
  url: string;
  /** Lighthouse performance score, 0 to 100. */
  performance: number | null;
  /** Average of the four Lighthouse categories, 0 to 100. */
  overall: number | null;
};

export type UnlighthouseData = {
  skipped?: boolean;
  pages?: UnlighthousePage[];
  pagesScanned?: number;
  maxPages?: number;
  /** Mean performance score across the scanned pages, 0 to 100. */
  averagePerformance?: number | null;
  /** Mean of the four categories across pages, 0 to 100. */
  averageOverall?: number | null;
  worst?: UnlighthousePage | null;
};

export type UnlighthouseRun =
  | { ok: true; pages: UnlighthousePage[] }
  | { ok: false; reason: string };

/** Runs the whole-site scan for one site. Injected so tests never start a browser. */
export type UnlighthouseRunner = (args: {
  site: string;
  maxPages: number;
  chromePath?: string;
  timeoutMs: number;
}) => Promise<UnlighthouseRun>;

export type UnlighthouseDeps = {
  enabled: boolean;
  maxPages?: number;
  chromePath?: string;
  runner?: UnlighthouseRunner;
};

const CHROME_CANDIDATES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/opt/pw-browsers/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
];

export function findChrome(explicit?: string): string | null {
  const list = [explicit, process.env.CHROME_PATH, ...CHROME_CANDIDATES].filter(
    Boolean
  ) as string[];
  return list.find((p) => existsSync(p)) ?? null;
}

export const clampPages = (n: number | undefined) =>
  Math.max(1, Math.min(HARD_MAX_PAGES, Math.floor(n ?? DEFAULT_MAX_PAGES) || DEFAULT_MAX_PAGES));

type CiResult = {
  routes?: {
    path?: string;
    score?: number;
    categories?: Record<string, { score?: number | null }>;
  }[];
};

/** Reads Unlighthouse's `ci-result.json` (jsonExpanded reporter) into pages. Pure. */
export function parseCiResult(json: CiResult, site: string, maxPages: number): UnlighthousePage[] {
  const pct = (v: number | null | undefined) =>
    typeof v === 'number' ? Math.round(v * 100) : null;
  const base = normUrl(site).replace(/\/+$/, '');
  return (json.routes ?? []).slice(0, maxPages).map((r) => ({
    path: r.path ?? '/',
    url: `${base}${r.path ?? '/'}`,
    performance: pct(r.categories?.performance?.score),
    overall: pct(r.score)
  }));
}

/** Default runner: `npx unlighthouse-ci` at a pinned version, in a throwaway folder. */
export const runUnlighthouseLocal: UnlighthouseRunner = async ({
  site,
  maxPages,
  chromePath,
  timeoutMs
}) => {
  const chrome = findChrome(chromePath);
  if (!chrome) return { ok: false, reason: 'Chrome or Chromium was not found' };
  const dir = await mkdtemp(join(tmpdir(), 'ps-unlighthouse-'));
  try {
    await assertPublicUrl(normUrl(site));
    const out = join(dir, 'out');
    await writeFile(
      join(dir, 'unlighthouse.config.json'),
      JSON.stringify({
        site: normUrl(site),
        cache: false,
        outputPath: out,
        scanner: { maxRoutes: maxPages, samples: 1, device: 'mobile', throttle: true },
        ci: { reporter: 'jsonExpanded' }
      })
    );
    await new Promise<void>((resolve, reject) => {
      execFile(
        'npx',
        [
          '--yes',
          '--package',
          `@unlighthouse/cli@${UNLIGHTHOUSE_VERSION}`,
          'unlighthouse-ci',
          '--root',
          dir,
          '--no-cache',
          '--reporter',
          'jsonExpanded'
        ],
        {
          cwd: dir,
          timeout: timeoutMs,
          env: { ...process.env, CHROME_PATH: chrome },
          maxBuffer: 8_000_000
        },
        (err) => (err ? reject(err) : resolve())
      );
    });
    const json = JSON.parse(await readFile(join(out, 'ci-result.json'), 'utf8')) as CiResult;
    const pages = parseCiResult(json, site, maxPages);
    return pages.length
      ? { ok: true, pages }
      : {
          ok: false,
          reason: 'Unlighthouse returned no pages (the site may turn away automated browsers)'
        };
  } catch (e) {
    const msg = e instanceof Error ? e.message.split('\n')[0].slice(0, 160) : 'error';
    return { ok: false, reason: `Unlighthouse could not run: ${msg}` };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const mean = (xs: number[]) =>
  xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null;

export async function collectUnlighthouse(
  input: { website: string },
  deps: UnlighthouseDeps,
  now: Date = new Date()
): Promise<CollectorResult<UnlighthouseData>> {
  const checkedAt = today(now);
  const base = { collector: 'unlighthouse' as const, checkedAt };
  if (!deps.enabled)
    return {
      ...base,
      status: 'unknown',
      data: { skipped: true },
      evidence: [],
      note: 'skipped: whole-site scan is off (PROBLEM_SCAN_UNLIGHTHOUSE_ENABLED)'
    };
  if (!input.website.trim())
    return {
      ...base,
      status: 'unknown',
      data: { skipped: true },
      evidence: [],
      note: 'no website'
    };
  const maxPages = clampPages(deps.maxPages);
  const run = await (deps.runner ?? runUnlighthouseLocal)({
    site: input.website,
    maxPages,
    chromePath: deps.chromePath,
    timeoutMs: 8 * 60_000
  }).catch((e: unknown): UnlighthouseRun => ({
    ok: false,
    reason: `Unlighthouse could not run: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}`
  }));
  if (!run.ok)
    return {
      ...base,
      status: 'unknown',
      data: { skipped: true },
      evidence: [],
      note: `skipped: ${run.reason}`
    };
  const pages = run.pages.slice(0, maxPages);
  const perf = pages.map((p) => p.performance).filter((x): x is number => x !== null);
  const overall = pages.map((p) => p.overall).filter((x): x is number => x !== null);
  const worst =
    pages
      .filter((p) => p.performance !== null)
      .toSorted((a, b) => a.performance! - b.performance!)[0] ?? null;
  return {
    ...base,
    status: pages.length ? 'ok' : 'unknown',
    data: {
      pages,
      pagesScanned: pages.length,
      maxPages,
      averagePerformance: mean(perf),
      averageOverall: mean(overall),
      worst
    },
    evidence: [
      evidence(
        normUrl(input.website),
        `Unlighthouse whole-site Lighthouse run, ${pages.length} page(s), cap ${maxPages}`,
        checkedAt
      ),
      ...(worst
        ? [evidence(worst.url, `lowest page: performance ${worst.performance}/100`, checkedAt)]
        : [])
    ],
    note: pages.length ? '' : 'no pages returned'
  };
}
