import { StatusPill, type Tone } from '@/components/ui/status-pill';

const MAP: Record<string, { label: string; tone: Tone }> = {
  running: { label: 'Running', tone: 'neutral' },
  ok: { label: 'Succeeded', tone: 'gain' },
  failed: { label: 'Failed', tone: 'alert' },
  retrying: { label: 'Retrying', tone: 'attention' },
  skipped: { label: 'Skipped', tone: 'neutral' }
};

/** Status is always words plus a dot, never colour alone. */
export function RunStatus({ status }: { status: string }) {
  const s = MAP[status] ?? { label: status, tone: 'neutral' as Tone };
  return <StatusPill tone={s.tone}>{s.label}</StatusPill>;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return 'Still running';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}
