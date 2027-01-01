// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { Icons } from '@/components/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { kindLabel, type DocumentItem } from '@/lib/documents-view';
import { formatDate } from '@/lib/format';
import { DownloadLink } from './download-link';

/** On a phone the type and date sit under the name and the download button keeps only its icon. */
export function DocumentList({
  documents,
  timeZone
}: {
  documents: DocumentItem[];
  timeZone: string;
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead className='hidden md:table-cell'>Type</TableHead>
          <TableHead className='hidden md:table-cell'>Added</TableHead>
          <TableHead>
            <span className='sr-only'>Download</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {documents.map((document) => {
          const added = formatDate(document.createdAt, { month: 'short', timeZone });
          return (
            <TableRow key={document.id}>
              <TableCell className='w-full max-w-0 py-2 whitespace-normal'>
                <div className='flex min-w-0 items-center gap-3'>
                  <Icons.fileTypePdf
                    className='text-muted-foreground size-5 shrink-0'
                    aria-hidden='true'
                  />
                  <span className='flex min-w-0 flex-col'>
                    <span className='font-medium break-words'>{document.title}</span>
                    <span className='text-muted-foreground text-xs md:hidden'>
                      {kindLabel(document.kind)} · {added}
                    </span>
                  </span>
                </div>
              </TableCell>
              <TableCell className='text-muted-foreground hidden md:table-cell'>
                {kindLabel(document.kind)}
              </TableCell>
              <TableCell className='text-muted-foreground hidden md:table-cell'>{added}</TableCell>
              <TableCell className='py-2 text-right'>
                <DownloadLink
                  id={document.id}
                  title={document.title}
                  labelClassName='sr-only sm:not-sr-only'
                />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
