import type { Tone } from '@/components/ui/status-pill';
import type { HealthTone } from '@/server/platform';

export const healthTone: Record<HealthTone, Tone> = {
  green: 'gain',
  amber: 'attention',
  red: 'alert',
  unknown: 'neutral'
};

/** A value that could not be read shows as "unknown", never as zero (SPEC-7-08 A3). */
export function known<T>(value: T | null | undefined, show: (v: T) => string): string {
  return value === null || value === undefined ? 'unknown' : show(value);
}

export function bytesLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}
