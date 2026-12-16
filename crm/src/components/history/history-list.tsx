import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import { cn } from '@/lib/utils';
import type { HistoryFilter, HistoryPage, HistoryRow, HistorySource } from '@/server/history';

// SPEC-O2 History tab body. Server-rendered: filters and paging are plain links, rows open with
// <details> so the keyboard and screen readers work without client JavaScript.

const FILTERS: { key: HistoryFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'blocked', label: 'Blocked sends' },
  { key: 'changes', label: 'Changes' },
  { key: 'messages', label: 'Messages' }
];

const SOURCE_LABEL: Record<HistorySource, string> = {
  activity: 'Activity',
  audit: 'Change log',
  decision: 'Consent check',
  message: 'Message',
  run: 'Run'
};

const ACTOR_LABEL = {
  person: 'A person',
  alex: 'Alex',
  automation: 'Automation',
  system: 'System'
} as const;

function when(iso: string, timeZone: string) {
  const d = new Date(iso);
  return {
    local: d.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone }),
    utc: d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC'
  };
}

function Outcome({ row }: { row: HistoryRow }) {
  if (row.outcome === 'blocked') return <Badge variant='error'>Blocked</Badge>;
  if (row.outcome === 'failed') return <Badge variant='error'>Failed</Badge>;
  if (row.outcome === 'sent') return <Badge variant='secondary'>Sent</Badge>;
  return null;
}

function Row({
  row,
  timeZone,
  staffView
}: {
  row: HistoryRow;
  timeZone: string;
  staffView: boolean;
}) {
  const t = when(row.at, timeZone);
  const who = row.actor.name ?? ACTOR_LABEL[row.actor.kind];
  return (
    <li className='border-b last:border-b-0'>
      <details className='group'>
        <summary className='flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm marker:content-none'>
          <span className='text-muted-foreground w-24 shrink-0 text-xs'>
            {SOURCE_LABEL[row.source]}
          </span>
          <span className='min-w-0 flex-1 font-medium break-words'>{row.title}</span>
          <Outcome row={row} />
          <span className='text-muted-foreground text-xs'>{who}</span>
          <time dateTime={row.at} title={t.utc} className='text-muted-foreground text-xs'>
            {t.local}
          </time>
        </summary>
        <div className='text-muted-foreground space-y-1 pb-3 pl-0 text-sm sm:pl-27'>
          {row.detail ? (
            <p className='break-words'>{row.detail}</p>
          ) : (
            <p>No more detail for this entry.</p>
          )}
          {staffView && row.runId ? (
            <p className='text-xs'>
              Run <code className='bg-muted rounded px-1'>{row.runId.slice(0, 8)}</code>
            </p>
          ) : null}
          <p className='text-xs'>{t.utc}</p>
        </div>
      </details>
    </li>
  );
}

export function HistoryList({
  page,
  error,
  basePath,
  filter,
  timeZone
}: {
  page: HistoryPage | null;
  error?: boolean;
  /** Path the chips and the older link point at, e.g. `/dashboard/contacts/<id>`. */
  basePath: string;
  filter: HistoryFilter;
  timeZone: string;
}) {
  const href = (f: HistoryFilter, cursor?: string) => {
    const q = new URLSearchParams();
    if (f !== 'all') q.set('history', f);
    if (cursor) q.set('hcursor', cursor);
    const qs = q.toString();
    return `${basePath}${qs ? `?${qs}` : ''}#history`;
  };
  return (
    <div>
      <nav aria-label='History filters' className='mb-3 flex flex-wrap gap-2'>
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={href(f.key)}
            aria-current={f.key === filter ? 'true' : undefined}
            className={cn(
              'inline-flex min-h-11 items-center rounded-md border px-3 text-sm',
              f.key === filter
                ? 'bg-primary text-primary-foreground border-primary'
                : 'hover:bg-muted'
            )}
          >
            {f.label}
          </Link>
        ))}
      </nav>
      {error || !page ? (
        <p role='alert' className='text-destructive text-sm'>
          Could not load history. Try again.
        </p>
      ) : (
        <>
          {page.failedSources.length > 0 && (
            <p role='status' className='text-muted-foreground mb-2 text-sm'>
              Some history could not be loaded.
            </p>
          )}
          {page.runsOff && (
            <p role='status' className='text-muted-foreground mb-2 text-sm'>
              Run details are off.
            </p>
          )}
          {page.masked && (
            <p className='text-muted-foreground mb-2 text-xs'>
              Phone numbers and emails are masked.
            </p>
          )}
          {page.rows.length === 0 ? (
            <EmptyState
              title='No history yet'
              description='Nothing has happened to this record yet.'
            />
          ) : (
            <ol aria-label='History, newest first'>
              {page.rows.map((r) => (
                <Row
                  key={`${r.source}-${r.id}`}
                  row={r}
                  timeZone={timeZone}
                  staffView={page.staffView}
                />
              ))}
            </ol>
          )}
          {page.nextCursor && (
            <Link
              href={href(filter, page.nextCursor)}
              className='mt-3 inline-flex min-h-11 items-center text-sm underline underline-offset-2'
            >
              Older history
            </Link>
          )}
        </>
      )}
    </div>
  );
}
