'use client';

import { IconLayoutKanban, IconTable } from '@tabler/icons-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';

import { cn } from '@/lib/utils';

const VIEWS = [
  ['board', 'Board', IconLayoutKanban],
  ['table', 'Table', IconTable]
] as const;

/** Board or table. The choice is in the address bar, so a link or a reload keeps it. */
export function ViewSwitch() {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = params.get('view') === 'table' ? 'table' : 'board';

  const href = (view: 'board' | 'table') => {
    const next = new URLSearchParams(params.toString());
    if (view === 'table') next.set('view', view);
    else for (const key of ['view', 'page', 'perPage', 'sort']) next.delete(key);
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  };

  return (
    <nav aria-label='View' className='bg-muted flex w-fit gap-1 rounded-lg p-1'>
      {VIEWS.map(([view, label, Icon]) => (
        <Link
          key={view}
          href={href(view)}
          prefetch={false}
          aria-current={current === view ? 'true' : undefined}
          className={cn(
            'focus-visible:ring-ring inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-sm font-medium focus-visible:ring-2 focus-visible:outline-none',
            current === view
              ? 'bg-card text-foreground shadow-xs'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Icon className='size-4' aria-hidden='true' />
          {label}
        </Link>
      ))}
    </nav>
  );
}
