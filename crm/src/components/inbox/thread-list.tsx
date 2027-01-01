// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import { Initials } from '@/components/inbox/initials';
import { ThreadSearch } from '@/components/inbox/thread-search';
import { cn } from '@/lib/utils';
import type { ThreadRow } from '@/server/inbox';

const when = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
});

/** Unread is bold, a dot and a count in words, never colour alone. */
export function ThreadList({
  rows,
  selected,
  hrefFor,
  more = false,
  footer
}: {
  rows: ThreadRow[];
  selected: string | null;
  hrefFor: (threadKey: string) => string;
  more?: boolean;
  footer?: React.ReactNode;
}) {
  const items = rows.map((t) => {
    const label = t.name ?? t.counterpart ?? 'Unknown number';
    return {
      key: t.threadKey,
      text: `${label} ${t.counterpart ?? ''} ${t.lastPreview}`,
      node: (
        <Link
          href={hrefFor(t.threadKey)}
          aria-current={selected === t.threadKey ? 'true' : undefined}
          data-thread-row
          className={cn(
            'hover:bg-muted flex min-h-11 gap-2.5 px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            selected === t.threadKey && 'bg-muted'
          )}
        >
          <Initials name={label} className={cn(selected === t.threadKey && 'bg-card')} />
          <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
            <span className='flex items-center justify-between gap-2'>
              <span
                className={cn(
                  'truncate text-sm',
                  t.unreadCount > 0 ? 'font-semibold' : 'font-medium'
                )}
              >
                {t.unreadCount > 0 && (
                  <span
                    aria-hidden='true'
                    className='bg-primary mr-2 inline-block size-2 rounded-full'
                  />
                )}
                {label}
              </span>
              <time dateTime={t.lastActivityAt} className='text-muted-foreground shrink-0 text-xs'>
                {when.format(new Date(t.lastActivityAt))}
              </time>
            </span>
            <span className='text-muted-foreground truncate text-sm'>
              {t.lastDirection === 'outbound' ? 'You: ' : ''}
              {t.lastPreview}
            </span>
            <span className='text-muted-foreground flex flex-wrap gap-x-3 text-xs'>
              {t.unreadCount > 0 && <span>{t.unreadCount} unread</span>}
              {t.status === 'closed' && <span>Closed</span>}
              {t.status === 'snoozed' && t.snoozedUntil && <span>Snoozed</span>}
              {t.contactId === null && <span>Not linked to a contact</span>}
            </span>
          </span>
        </Link>
      )
    };
  });
  return <ThreadSearch items={items} more={more} footer={footer} />;
}
