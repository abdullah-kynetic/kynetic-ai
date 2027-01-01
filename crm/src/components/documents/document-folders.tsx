// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import Link from 'next/link';
import { Icons } from '@/components/icons';
import { documentsHref, type DocumentFolder, type DocumentsState } from '@/lib/documents-view';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

const count = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'file' : 'files'}`;

/** One folder per kind that has documents, plus the way back to all of them. */
export function DocumentFolders({
  folders,
  all,
  state,
  timeZone
}: {
  folders: DocumentFolder[];
  all: { count: number; newest: string | Date | undefined };
  state: DocumentsState;
  timeZone: string;
}) {
  const cards = [{ kind: '', name: 'All documents', ...all }, ...folders];
  return (
    <section aria-labelledby='document-folders' className='flex flex-col gap-2'>
      <h3 id='document-folders' className='text-lg font-medium'>
        Folders
      </h3>
      <ul className='grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-3'>
        {cards.map((folder) => {
          const selected = state.kind === folder.kind;
          return (
            <li key={folder.kind || 'all'} className='flex'>
              <Link
                href={documentsHref(state, { kind: folder.kind })}
                prefetch={false}
                scroll={false}
                aria-current={selected ? 'true' : undefined}
                className={cn(
                  'bg-card ring-foreground/10 hover:bg-muted focus-visible:ring-ring flex min-h-11 w-full min-w-0 flex-col gap-2 rounded-xl p-3 ring-1 focus-visible:ring-2 focus-visible:outline-none',
                  selected && 'ring-primary ring-2'
                )}
              >
                <span className='flex min-w-0 items-center gap-2'>
                  <span className='bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-lg'>
                    <Icons.folder className='size-4.5' aria-hidden='true' />
                  </span>
                  <span className='flex min-w-0 flex-col'>
                    <span className='text-sm font-medium break-words'>{folder.name}</span>
                    <span className='text-muted-foreground text-xs'>{count(folder.count)}</span>
                  </span>
                </span>
                {folder.newest ? (
                  <span className='text-muted-foreground text-xs'>
                    Latest {formatDate(folder.newest, { month: 'short', timeZone })}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
