// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button';

export type TodayRow = { id: string; title: string; when: string };

const SHOWN = 5;

/** One "today" list: how many, the first few, and the way to the full list. */
export function TodayCard({
  title,
  count,
  rows,
  empty,
  href,
  action
}: {
  title: string;
  count: number;
  rows: TodayRow[];
  empty: ReactNode;
  href: string;
  action: string;
}) {
  const id = `dashboard-${title.toLowerCase().replaceAll(/[^a-z]+/g, '-')}`;
  return (
    <section
      aria-labelledby={id}
      className='bg-card grid min-w-0 grid-cols-[1fr_auto] content-start items-center gap-x-3 gap-y-2 rounded-[var(--radius-card)] border p-4 sm:p-5'
    >
      <h2 id={id} className='text-base font-medium'>
        {title}
        {/* The count stays on the line of the last word. */}
        {'\u00a0'}
        <span className='text-muted-foreground font-mono text-sm tabular-nums'>{count}</span>
      </h2>
      <Link href={href} className={buttonVariants({ variant: 'outline' })}>
        {action}
      </Link>
      <div className='col-span-2 min-w-0'>
        {rows.length ? (
          <>
            <ul className='divide-y text-sm'>
              {rows.slice(0, SHOWN).map((row) => (
                <li key={row.id} className='flex justify-between gap-3 py-2'>
                  <span className='min-w-0 break-words'>{row.title}</span>
                  <span className='text-muted-foreground shrink-0 text-right'>{row.when}</span>
                </li>
              ))}
            </ul>
            {count > SHOWN ? (
              <p className='text-muted-foreground mt-1 text-xs'>and {count - SHOWN} more</p>
            ) : null}
          </>
        ) : (
          <p className='text-muted-foreground text-sm'>{empty}</p>
        )}
      </div>
    </section>
  );
}
