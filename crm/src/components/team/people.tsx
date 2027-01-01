// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
'use client';

import { Icons } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { LAYOUT_COOKIE_MAX_AGE } from '@/lib/layout-preferences';
import { initials, PEOPLE_VIEW_COOKIE, type PeopleView } from '@/lib/people-view';
import * as React from 'react';

/** The table or cards switch, remembered in a cookie. */
export function usePeopleView(initial: PeopleView) {
  const [view, setView] = React.useState(initial);
  const change = (next: PeopleView) => {
    setView(next);
    document.cookie = `${PEOPLE_VIEW_COOKIE}=${next}; path=/; max-age=${LAYOUT_COOKIE_MAX_AGE}; SameSite=Lax`;
  };
  return [view, change] as const;
}

export function ViewSwitch({
  view,
  onChange
}: {
  view: PeopleView;
  onChange: (view: PeopleView) => void;
}) {
  return (
    <div role='group' aria-label='Layout' className='ml-auto flex gap-1'>
      {(
        [
          ['table', 'Table view', Icons.list],
          ['grid', 'Grid view', Icons.grid]
        ] as const
      ).map(([value, label, Icon]) => (
        <Button
          key={value}
          variant='outline'
          size='icon'
          aria-label={label}
          aria-pressed={view === value}
          className='aria-pressed:bg-muted aria-pressed:border-primary'
          onClick={() => onChange(value)}
        >
          <Icon aria-hidden='true' />
        </Button>
      ))}
    </div>
  );
}

/** Avatar, name and email. The name is left out when it only repeats the email. */
export function Person({ name, email }: { name: string | null; email: string }) {
  return (
    <div className='flex min-w-0 items-center gap-3 in-[td]:min-w-56'>
      {/* A plain circle: there is never a photo, and the shared Avatar costs hydration on every row. */}
      <span
        aria-hidden='true'
        className='bg-muted text-muted-foreground border-border flex size-10 shrink-0 items-center justify-center rounded-full border text-sm'
      >
        {initials(name || email)}
      </span>
      <div className='min-w-0 wrap-anywhere whitespace-normal'>
        <div className='font-medium'>{name || email}</div>
        {name ? <div className='text-muted-foreground text-xs'>{email}</div> : null}
      </div>
    </div>
  );
}

/** Count of what matched, with page buttons once there is more than one page. */
export function Pager({
  total,
  noun,
  page,
  pages,
  onPage
}: {
  total: number;
  noun: [one: string, many: string];
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className='flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3'>
      <p role='status' className='text-muted-foreground text-sm tabular-nums'>
        {total} {total === 1 ? noun[0] : noun[1]}
        {pages > 1 ? `, page ${page + 1} of ${pages}` : ''}
      </p>
      {pages > 1 ? (
        <div className='flex gap-2'>
          <Button variant='outline' disabled={page === 0} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <Button variant='outline' disabled={page === pages - 1} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </div>
      ) : null}
    </div>
  );
}
