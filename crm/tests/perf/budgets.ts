// Targets P1 to P4 of docs/saas/studio-admin-hq/00-finished-product.md. Constants, so a change is a
// reviewed diff. Never loosen a number to get a run green: fix the page.
import { BUDGET } from '../../src/lib/public-surface/budget';

export const PERF_BUDGET = {
  /** P1. Largest Contentful Paint, 75th percentile. */
  lcpMs: BUDGET.vitals.lcpMs,
  /** P2. One interaction paints a response within this. */
  interactionMs: 200,
  /** P2. Total blocking time on load. */
  tbtMs: BUDGET.vitals.tbtMs,
  /** P3. Cumulative Layout Shift. */
  cls: BUDGET.vitals.cls,
  /** P4. A route's first load JavaScript may grow this much over its baseline. */
  scriptGrowth: 0.1,
  /** P4. A route with no baseline ships at most this much, as transferred. */
  newRouteScriptBytes: 200 * 1024
} as const;

/** Cold loads per route. */
export const RUNS = 5;

/** Mid range phone: the Lighthouse mobile preset. */
export const PHONE = {
  viewport: { width: 390, height: 844 },
  cpuSlowdown: 4,
  latencyMs: 150,
  downloadBitsPerSecond: 1_600_000,
  uploadBitsPerSecond: 750_000
} as const;
