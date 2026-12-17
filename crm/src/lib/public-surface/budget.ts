// SPEC-5-07 section 3. The standards are code constants so a change to a budget is a reviewed diff.
// Never loosen a number to get a check green (standing rule): fix the page.

export const BUDGET = {
  /** Transferred weight, gzip, first view. Bytes. */
  weightBytes: { page: 300 * 1024, form: 120 * 1024, survey: 80 * 1024 },
  imageBytes: { total: 200 * 1024, hero: 120 * 1024 },
  /** JavaScript on public pages. These surfaces ship none, so the limit is a ceiling for later features. */
  scriptBytes: 45 * 1024,
  requests: 15,
  /** Warn above this share of the weight budget. */
  warnShare: 0.8,
  minTargetPx: 24,
  defaultTargetPx: 44,
  /** WCAG 2.2 AA contrast ratios. */
  contrast: { body: 4.5, large: 3, component: 3 },
  vitals: { lcpMs: 2500, cls: 0.1, tbtMs: 200 }
} as const;

export type SurfaceKind = 'form' | 'page' | 'survey';

export function weightBudget(kind: SurfaceKind): number {
  return kind === 'page' ? BUDGET.weightBytes.page : BUDGET.weightBytes[kind];
}

export const RESERVED_SLUGS = ['admin', 'api', 'sitemap'] as const;
