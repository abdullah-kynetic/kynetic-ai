// Part 1 of docs/saas/studio-admin-hq: P1 to P4 of 00-finished-product.md on a mid range phone profile,
// against the synthetic e2e server (made up data, outbound off). Run `bun run build`, then
// `bun run test:perf`. `-- --update-baseline` rewrites baseline.json.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { PERF_BUDGET, PHONE, RUNS } from './budgets';

const OWNER = '/tmp/kynetic-crm-e2e-owner.json';
const ADMIN = '/tmp/kynetic-crm-e2e-admin.json';
const BASELINE = join(process.cwd(), 'tests/perf/baseline.json');
const update = process.env.PERF_UPDATE_BASELINE === '1';
/** Comma separated paths, for debugging one screen. */
const only = process.env.PERF_ROUTES?.split(',');

type Route = {
  path: string;
  at: string;
  state: string;
  /** What is done for P2. Must not change any data. */
  interaction: string;
  act: (page: Page) => Promise<void>;
};

const tap = (page: Page, name: string | RegExp) =>
  page.locator('#main-content').getByRole('link', { name, exact: true }).first().tap();

const link = (path: string, at: string, interaction: string, name: string, to: RegExp): Route => ({
  path,
  at,
  state: at.startsWith('/admin') ? ADMIN : OWNER,
  interaction,
  act: async (page) => {
    await tap(page, name);
    await page.waitForURL(to);
  }
});

// `path` is the name the plan uses and the baseline key; `at` is the screen it lands on today.
const ROUTES: Route[] = [
  link('/dashboard', '/dashboard', 'change the date range', '30 days', /from=/),
  {
    path: '/dashboard/pipeline',
    at: '/dashboard/leads/pipeline',
    state: OWNER,
    interaction: "open a card's stage menu",
    act: async (page) => {
      await page
        .getByRole('button', { name: /^Move .* to stage$/ })
        .first()
        .tap();
      await expect(page.getByRole('menu')).toBeVisible();
    }
  },
  {
    path: '/dashboard/messages',
    at: '/dashboard/bookings/messages',
    state: OWNER,
    interaction: 'open a thread',
    act: async (page) => {
      await page.locator('#main-content a[href*="thread="]').first().tap();
      await page.waitForURL(/thread=/);
    }
  },
  link(
    '/dashboard/appointments',
    '/dashboard/bookings/appointments',
    'switch to agenda view',
    'agenda',
    /view=agenda/
  ),
  {
    path: '/dashboard/money/invoices',
    at: '/dashboard/money/invoices',
    state: OWNER,
    interaction: 'open an invoice',
    act: async (page) => {
      await page.locator('#main-content a', { hasText: 'INV-0900' }).first().tap();
      await page.waitForURL(/invoices\/[0-9a-f-]{36}/);
    }
  },
  link(
    '/dashboard/tasks',
    '/dashboard/leads/tasks',
    'show the whole team',
    'Show the whole team',
    /scope=all/
  ),
  link(
    '/dashboard/documents',
    '/dashboard/help/documents',
    'switch to the Reports tab',
    'Reports',
    /\/help\/reports/
  ),
  link(
    '/dashboard/settings/team',
    '/dashboard/settings/team',
    'switch to the Account tab',
    'Account',
    /\/dashboard\/settings$/
  ),
  link('/admin', '/admin', 'open all clients', 'Open all clients', /\/admin\/clients$/),
  link(
    '/admin/sales',
    '/admin/sales',
    'switch to the Leads tab',
    'Leads',
    /\/admin\/sales\/leads$/
  ),
  {
    path: '/admin/users',
    at: '/admin/settings/team',
    state: ADMIN,
    interaction: 'type in the user search',
    act: async (page) => {
      const search = page
        .getByRole('searchbox', { name: 'Search users' })
        .or(page.getByLabel('Search users'))
        .first();
      await search.tap();
      await search.press('a');
      await expect(search).toHaveValue('a');
    }
  }
];

type Sample = {
  lcpMs: number;
  cls: number;
  tbtMs: number;
  interactionMs: number;
  scriptBytes: number;
};
type Result = Sample & { at: string; interaction: string; misses: string[] };
type Baseline = { routes: Record<string, Result> };

type Collected = {
  lcp: number;
  fcp: number;
  shifts: { at: number; value: number }[];
  longTasks: { at: number; duration: number }[];
  interactions: number[];
};

/** Runs in the page before any of its scripts. */
function observe() {
  const store: Collected = { lcp: 0, fcp: 0, shifts: [], longTasks: [], interactions: [] };
  (window as unknown as { perfStore: Collected }).perfStore = store;
  const on = (type: string, take: (entry: PerformanceEntry) => void, extra = {}) =>
    new PerformanceObserver((list) => list.getEntries().forEach(take)).observe({
      type,
      buffered: true,
      ...extra
    });
  on('largest-contentful-paint', (e) => (store.lcp = e.startTime));
  on('paint', (e) => {
    if (e.name === 'first-contentful-paint') store.fcp = e.startTime;
  });
  on('layout-shift', (e) => {
    const shift = e as PerformanceEntry & { value: number; hadRecentInput: boolean };
    if (!shift.hadRecentInput) store.shifts.push({ at: e.startTime, value: shift.value });
  });
  on('longtask', (e) => store.longTasks.push({ at: e.startTime, duration: e.duration }));
  on(
    'event',
    (e) => {
      if ((e as PerformanceEntry & { interactionId?: number }).interactionId)
        store.interactions.push(e.duration);
    },
    { durationThreshold: 16 }
  );
}

const read = (page: Page) =>
  page.evaluate(() => (window as unknown as { perfStore: Collected }).perfStore);

/** Largest session window: shifts under 1 s apart, window under 5 s. */
function layoutShiftScore(shifts: Collected['shifts']): number {
  let worst = 0;
  let sum = 0;
  let first = 0;
  let last = 0;
  for (const s of shifts) {
    if (s.at - last > 1000 || s.at - first > 5000) {
      sum = 0;
      first = s.at;
    }
    sum += s.value;
    last = s.at;
    worst = Math.max(worst, sum);
  }
  return worst;
}

/** Blocking time after first paint: what each long task runs past 50 ms. */
const blockingTime = (c: Collected) =>
  c.longTasks.reduce((total, t) => {
    const after = t.at + t.duration - Math.max(t.at, c.fcp);
    return total + Math.max(0, after - 50);
  }, 0);

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 20_000 });
  await page.waitForTimeout(1000);
}

async function coldLoad(browser: Browser, baseURL: string, route: Route): Promise<Sample> {
  const context = await browser.newContext({
    baseURL,
    storageState: route.state,
    viewport: PHONE.viewport,
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block'
  });
  try {
    await context.addInitScript(observe);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: PHONE.latencyMs,
      downloadThroughput: PHONE.downloadBitsPerSecond / 8,
      uploadThroughput: PHONE.uploadBitsPerSecond / 8
    });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: PHONE.cpuSlowdown });

    const scripts: Promise<number>[] = [];
    page.on('requestfinished', (request) => {
      if (request.resourceType() === 'script')
        scripts.push(request.sizes().then((s) => s.responseBodySize));
    });
    const response = await page.goto(route.at, { waitUntil: 'load' });
    await settle(page);
    // A redirect or an error page would give good looking numbers for the wrong screen.
    expect(response?.status(), route.path).toBe(200);
    expect(new URL(page.url()).pathname, 'no redirect').toBe(route.at);
    const loaded = await read(page);
    const scriptBytes = (await Promise.all(scripts)).reduce((a, b) => a + b, 0);
    expect(loaded.lcp, `${route.path} LCP entry`).toBeGreaterThan(0);

    const before = loaded.interactions.length;
    await route.act(page);
    await page.waitForTimeout(1500);
    const taps = (await read(page)).interactions.slice(before);
    return {
      lcpMs: loaded.lcp,
      cls: layoutShiftScore(loaded.shifts),
      tbtMs: blockingTime(loaded),
      // No entry means the response painted under the 16 ms reporting floor.
      interactionMs: taps.length ? Math.max(...taps) : 16,
      scriptBytes
    };
  } finally {
    await context.close();
  }
}

const p75 = (values: number[]) =>
  values.toSorted((a, b) => a - b)[Math.ceil(values.length * 0.75) - 1]!;

function misses(path: string, r: Sample, baseline: Baseline | null): string[] {
  const out: string[] = [];
  if (r.lcpMs > PERF_BUDGET.lcpMs) out.push('P1 LCP');
  if (r.interactionMs > PERF_BUDGET.interactionMs) out.push('P2 interaction');
  if (r.tbtMs > PERF_BUDGET.tbtMs) out.push('P2 TBT');
  if (r.cls > PERF_BUDGET.cls) out.push('P3 CLS');
  const was = baseline?.routes[path];
  if (was) {
    if (r.scriptBytes > was.scriptBytes * (1 + PERF_BUDGET.scriptGrowth))
      out.push('P4 JS grew over 10%');
  } else if (baseline && r.scriptBytes > PERF_BUDGET.newRouteScriptBytes)
    out.push('P4 new route over 200 KB');
  return out;
}

test('P1 to P4 on a mid range phone', async ({ browser, baseURL }) => {
  test.setTimeout(45 * 60_000);
  const baseline: Baseline | null =
    !update && existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : null;
  if (!update) expect(baseline, 'baseline.json is missing').not.toBeNull();

  const results: Record<string, Result> = {};
  const rows: Record<string, string | number>[] = [];
  for (const route of ROUTES.filter((r) => !only || only.includes(r.path))) {
    const samples: Sample[] = [];
    for (let run = 0; run < RUNS; run++) samples.push(await coldLoad(browser, baseURL!, route));
    const at = (key: keyof Sample) => p75(samples.map((s) => s[key]));
    const measured: Sample = {
      lcpMs: Math.round(at('lcpMs')),
      cls: Math.round(at('cls') * 1000) / 1000,
      tbtMs: Math.round(at('tbtMs')),
      interactionMs: Math.round(at('interactionMs')),
      scriptBytes: at('scriptBytes')
    };
    const missed = misses(route.path, measured, baseline);
    results[route.path] = {
      at: route.at,
      ...measured,
      interaction: route.interaction,
      misses: missed
    };
    const known = baseline?.routes[route.path]?.misses ?? [];
    rows.push({
      route: route.path,
      'LCP ms': measured.lcpMs,
      CLS: measured.cls,
      'TBT ms': measured.tbtMs,
      'tap ms': measured.interactionMs,
      'JS KB': Math.round(measured.scriptBytes / 1024),
      result: missed.length
        ? missed.map((m) => (known.includes(m) ? `${m} (known gap)` : m)).join(', ')
        : 'ok'
    });
    console.log(JSON.stringify(rows.at(-1)));
  }
  console.table(rows);

  if (update) {
    expect(only, 'the baseline needs every route').toBeUndefined();
    writeFileSync(
      BASELINE,
      `${JSON.stringify(
        {
          recordedAt: new Date().toISOString(),
          commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
          machine: { cpus: cpus().length, chromium: browser.version() },
          profile: PHONE,
          runs: RUNS,
          percentile: 75,
          routes: results
        },
        null,
        2
      )}\n`
    );
    return;
  }
  const failed = Object.entries(results)
    .filter(([, r]) => r.misses.length)
    .map(([path, r]) => `${path}: ${r.misses.join(', ')}`);
  expect(failed, 'budget misses').toEqual([]);
});
