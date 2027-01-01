// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icons } from '@/components/icons';

export type StatTile = {
  label: string;
  value: ReactNode;
  /** What the figure compares to or counts, in a few words. */
  note?: ReactNode;
  /** The one figure on the screen that carries the accent. */
  key?: boolean;
  /** The list behind the figure. The whole tile is then the link. */
  href?: string;
};

/** Headline numbers: a label, a figure, one line of context. The one tile look for every area. */
export function StatTiles({
  label,
  tiles,
  className
}: {
  label: string;
  tiles: readonly StatTile[];
  className?: string;
}) {
  // Fill whole rows: 2 in halves, 3 and 6 tiles in threes, 5 in one row, anything else in fours.
  const wide =
    tiles.length === 2
      ? 'lg:grid-cols-2'
      : tiles.length === 3 || tiles.length === 6
        ? 'lg:grid-cols-3'
        : tiles.length === 5
          ? 'lg:grid-cols-5'
          : 'lg:grid-cols-4';
  const card = 'bg-card flex h-full flex-col gap-1 rounded-[var(--radius-card)] border p-3 sm:p-4';
  return (
    <ul
      aria-label={label}
      className={`grid grid-cols-2 gap-3 sm:gap-4 ${wide} [&>li]:min-w-0 [&>li:last-child:nth-child(odd)]:col-span-2 lg:[&>li:last-child:nth-child(odd)]:col-span-1 ${className ?? ''}`}
    >
      {tiles.map((tile) => {
        const body = (
          <>
            <span className='text-muted-foreground flex items-start justify-between gap-2 text-[13px] leading-5'>
              {tile.label}
              {tile.href ? (
                <Icons.arrowRight
                  aria-hidden='true'
                  className='mt-0.5 size-4 shrink-0 rtl:rotate-180'
                />
              ) : null}
            </span>
            <span
              className={`text-2xl/8 font-medium tracking-[-0.01em] tabular-nums ${tile.key ? 'text-primary-text' : ''}`}
            >
              {tile.value}
            </span>
            {tile.note ? (
              <span className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-4'>
                {tile.note}
              </span>
            ) : null}
          </>
        );
        return (
          <li key={tile.label}>
            {tile.href ? (
              <Link
                href={tile.href}
                className={`${card} hover:bg-secondary focus-visible:ring-ring min-h-11 transition-colors focus-visible:ring-2 focus-visible:outline-none`}
              >
                {body}
              </Link>
            ) : (
              <div className={card}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
