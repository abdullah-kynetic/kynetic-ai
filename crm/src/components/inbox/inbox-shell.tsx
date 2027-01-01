// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import * as React from 'react';

import { cn } from '@/lib/utils';

/** Which one screen a phone shows. Wider screens add the other columns beside it. */
export type InboxView = 'list' | 'thread' | 'details';

/**
 * The mail layout on a plain CSS grid: list, conversation, details. The columns follow the width of
 * the page area, not the window, so collapsing the sidebar is counted too.
 */
export function InboxShell({
  view,
  list,
  thread,
  details,
  detailsLabel = 'Contact details',
  listLabel = 'Conversation list',
  threadLabel = 'Conversation',
  detailsBelowList = false
}: {
  view: InboxView;
  list: React.ReactNode;
  thread: React.ReactNode;
  /** Left out when there is nothing to show, and the conversation takes the room. */
  details?: React.ReactNode;
  detailsLabel?: string;
  listLabel?: string;
  threadLabel?: string;
  /** Keep the details under the list on narrow screens (they hold a form that must be reachable). */
  detailsBelowList?: boolean;
}) {
  return (
    <div className='@container min-w-0'>
      <div
        className={cn(
          'bg-card grid grid-cols-[minmax(0,1fr)] overflow-hidden rounded-xl border',
          '@min-[42rem]:grid-cols-[18rem_minmax(0,1fr)]',
          details && '@min-[58rem]:grid-cols-[18rem_minmax(0,1fr)_16rem]',
          detailsBelowList
            ? '@min-[58rem]:h-[max(30rem,calc(100dvh-22rem))] @min-[58rem]:grid-rows-[minmax(0,1fr)]'
            : '@min-[42rem]:h-[max(30rem,calc(100dvh-22rem))] @min-[42rem]:grid-rows-[minmax(0,1fr)]'
        )}
      >
        <section
          aria-label={listLabel}
          className={cn(
            'min-h-0 min-w-0 flex-col @min-[42rem]:border-r',
            view === 'list' ? 'flex' : 'hidden @min-[42rem]:flex'
          )}
        >
          {list}
        </section>
        <section
          aria-label={threadLabel}
          className={cn(
            // Scrolls as a whole only when the actions and reply box outgrow the column.
            'min-h-0 min-w-0 flex-col overflow-y-auto',
            view === 'thread' && 'flex',
            view === 'list' && 'hidden @min-[42rem]:flex',
            view === 'details' && 'hidden @min-[58rem]:flex'
          )}
        >
          {thread}
        </section>
        {details ? (
          <aside
            aria-label={detailsLabel}
            className={cn(
              'min-h-0 min-w-0 flex-col overflow-y-auto @min-[58rem]:border-l',
              view === 'details' && 'flex',
              view === 'thread' && 'hidden @min-[58rem]:flex',
              view === 'list' &&
                (detailsBelowList
                  ? 'flex border-t @min-[42rem]:col-span-2 @min-[58rem]:col-span-1 @min-[58rem]:border-t-0'
                  : 'hidden @min-[58rem]:flex')
            )}
          >
            {details}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
