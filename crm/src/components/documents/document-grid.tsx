// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { Icons } from '@/components/icons';
import { Card, CardContent } from '@/components/ui/card';
import { kindLabel, type DocumentItem } from '@/lib/documents-view';
import { formatDate } from '@/lib/format';
import { DownloadLink } from './download-link';

// Every upload path accepts only PDF, so one file icon is the truth.
export function DocumentGrid({
  documents,
  timeZone
}: {
  documents: DocumentItem[];
  timeZone: string;
}) {
  return (
    <ul className='grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-4'>
      {documents.map((document) => (
        <li key={document.id} className='flex min-w-0'>
          <Card size='sm' className='w-full'>
            <CardContent className='flex flex-1 flex-col gap-3'>
              <div className='bg-muted/50 flex h-28 flex-col items-center justify-center gap-2 rounded-lg'>
                <Icons.fileTypePdf className='text-muted-foreground size-10' aria-hidden='true' />
                <span className='text-muted-foreground text-xs'>{kindLabel(document.kind)}</span>
              </div>
              <div className='flex flex-1 flex-col gap-1'>
                <span className='font-medium break-words'>{document.title}</span>
                <span className='text-muted-foreground text-sm'>
                  Added {formatDate(document.createdAt, { month: 'short', timeZone })}
                </span>
              </div>
              <DownloadLink id={document.id} title={document.title} />
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}
