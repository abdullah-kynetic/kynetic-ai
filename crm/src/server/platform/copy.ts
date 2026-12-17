// SPEC-7-08 section 10 and SPEC-7-10 section 10: every screen state's copy in one place, so a missing
// state fails a unit test (SPEC-7-08 A16) instead of rendering blank.

export const PLATFORM_STATES = [
  'loading',
  'empty',
  'error',
  'partial',
  'success',
  'noPermission',
  'snapshotsOff',
  'deleteOff',
  'deleteDialog'
] as const;
export type PlatformState = (typeof PLATFORM_STATES)[number];

export const PLATFORM_COPY: Record<PlatformState, string> = {
  loading: 'Loading clients',
  empty: 'No client accounts yet.',
  error: 'Could not load this. Nothing was changed.',
  partial: 'unknown',
  success: 'Health, usage against caps, last backup and outbound state for each client.',
  noPermission: 'Only Kynetic staff can open this page.',
  snapshotsOff: 'Size snapshots are off. Turn on PLATFORM_SIZE_SNAPSHOT_ENABLED.',
  deleteOff: 'Deletion is switched off.',
  deleteDialog: 'This cannot be undone. A backup was taken at {time}.'
};

export const COST_STATES = [
  'loading',
  'empty',
  'error',
  'partial',
  'success',
  'noPermission'
] as const;
export type CostState = (typeof COST_STATES)[number];

export const COST_COPY: Record<CostState, string> = {
  loading: 'Loading costs',
  empty: 'No usage recorded for this month yet.',
  error: 'Could not load costs. Nothing was changed.',
  partial: 'unknown',
  success: 'Cost per client for the month. Costs only, not prices.',
  noPermission: 'Only Kynetic staff can open this page.'
};

export const HEALTH_LABEL = {
  green: 'Healthy',
  amber: 'Watch',
  red: 'Needs attention',
  unknown: 'Unknown'
} as const;

/** "stale since <date>" note shown when a source could not be read or a snapshot is old. */
export function staleSince(date: string | null): string {
  return date ? `stale since ${date.slice(0, 10)}` : 'stale';
}

export function platformCopy(state: PlatformState, vars: Record<string, string> = {}): string {
  return PLATFORM_COPY[state].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? `{${k}}`);
}
