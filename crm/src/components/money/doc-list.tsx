// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import type { ReactNode } from 'react';
import { StatusPill, type Tone } from '@/components/ui/status-pill';
import { usd } from './format';

export type DocRow = {
  id: string;
  name: string;
  date: string;
  status: { tone: Tone; label: string };
  totalMinor: number;
};

/** The most a list asks the server for. */
export const LIST_LIMIT = 100;

const columns =
  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 px-4 md:grid-cols-[minmax(0,1fr)_13rem_8rem_7rem]';

/**
 * Quotes or invoices: status filter and the page's main action above, then one row per document.
 * On a phone a row is a two line card.
 */
export function DocList({
  base,
  noun,
  dateHeading,
  filters,
  active,
  rows,
  empty,
  action
}: {
  base: string;
  noun: 'quote' | 'invoice';
  dateHeading: string;
  filters: [value: string, label: string][];
  active: string;
  rows: DocRow[];
  empty: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className='grid gap-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <nav
          aria-label={`${noun === 'quote' ? 'Quote' : 'Invoice'} status filter`}
          className='flex flex-wrap gap-1.5'
        >
          {[['', 'All'] as const, ...filters].map(([value, label]) => (
            <Link
              key={value || 'all'}
              href={value ? `${base}?status=${value}` : base}
              aria-current={active === value ? 'true' : undefined}
              className='bg-card aria-[current=true]:bg-foreground aria-[current=true]:text-background focus-visible:ring-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3.5 text-sm focus-visible:ring-2 focus-visible:outline-none'
            >
              {label}
            </Link>
          ))}
        </nav>
        {action}
      </div>
      {rows.length === 0 ? (
        <p className='bg-card text-muted-foreground rounded-xl border p-6 text-sm'>{empty}</p>
      ) : (
        <div className='bg-card overflow-hidden rounded-xl border'>
          <div
            aria-hidden='true'
            className={`${columns} bg-muted/50 text-muted-foreground border-b py-2 text-xs font-medium max-md:hidden`}
          >
            <span>{noun === 'quote' ? 'Quote' : 'Invoice'}</span>
            <span>{dateHeading}</span>
            <span>Status</span>
            <span className='text-right'>Total</span>
          </div>
          <ul className='divide-y'>
            {rows.map((r) => (
              <li key={r.id}>
                <Link
                  href={`${base}/${r.id}`}
                  className={`${columns} hover:bg-muted/50 focus-visible:ring-ring min-h-11 items-center py-3 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset`}
                >
                  <span className='min-w-0 font-medium break-words'>{r.name}</span>
                  <span className='text-muted-foreground col-start-1 row-start-2 text-sm md:col-start-2 md:row-start-1'>
                    {r.date}
                  </span>
                  <span className='col-start-2 row-start-2 justify-self-end md:col-start-3 md:row-start-1 md:justify-self-start'>
                    <StatusPill tone={r.status.tone}>{r.status.label}</StatusPill>
                  </span>
                  <span className='col-start-2 row-start-1 text-right tabular-nums md:col-start-4'>
                    {usd(r.totalMinor)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === LIST_LIMIT ? (
        <p className='text-muted-foreground text-sm'>Showing the newest {LIST_LIMIT}.</p>
      ) : null}
    </div>
  );
}

/** The one primary action of a list page. */
export function NewDocLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className='bg-primary text-primary-foreground focus-visible:ring-ring inline-flex min-h-11 items-center rounded-md px-4 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none'
    >
      {children}
    </Link>
  );
}
