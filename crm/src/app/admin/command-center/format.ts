import type { KeyNumber, PeriodValue } from '@/server/command-center/key-numbers';

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0
});
const int = new Intl.NumberFormat('en-US');

export function formatValue(unit: KeyNumber['unit'], v: number): string {
  return unit === 'cents' ? usd.format(v / 100) : int.format(v);
}

/** "+3", "-2", "No change" or null when there is nothing to compare. */
export function formatChange(
  unit: KeyNumber['unit'],
  p: PeriodValue
): { text: string; dir: 'up' | 'down' | 'flat' } | null {
  if (p.change === null) return null;
  if (p.change === 0) return { text: 'No change', dir: 'flat' };
  const sign = p.change > 0 ? '+' : '-';
  return {
    text: `${sign}${formatValue(unit, Math.abs(p.change))}`,
    dir: p.change > 0 ? 'up' : 'down'
  };
}
