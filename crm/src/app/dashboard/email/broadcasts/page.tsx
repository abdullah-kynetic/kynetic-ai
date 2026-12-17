import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { BroadcastError, listBroadcasts, type BroadcastSummary } from '@/server/email';
import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createDraftAction } from './actions';
import { FormNotice, ModuleOff, NoPermission, SendingOffBanner } from './notices';
import { broadcastPageContext, dateTimeLabel, n, STATUS_LABEL, STATUS_TONE } from './shared';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Broadcasts', robots: { index: false, follow: false } };

// SPEC-6-02 section 10: the Broadcasts list. A table on wide screens, cards on a phone.

function when(b: BroadcastSummary) {
  if (b.finishedAt) return `Finished ${dateTimeLabel(b.finishedAt)}`;
  if (b.startedAt) return `Started ${dateTimeLabel(b.startedAt)}`;
  if (b.scheduledAt) return `Scheduled ${dateTimeLabel(b.scheduledAt)}`;
  return `Created ${dateTimeLabel(b.createdAt)}`;
}

const reached = (b: BroadcastSummary) =>
  b.status === 'draft' ? 'Not sent' : `${n(b.counts.sent)} sent, ${n(b.counts.skipped)} skipped`;

export default async function BroadcastsPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [query, page] = await Promise.all([searchParams, broadcastPageContext()]);
  if (page.kind === 'signed_out') redirect('/sign-in');
  if (page.kind === 'no_client')
    return (
      <PageContainer pageTitle='Broadcasts' access={false}>
        {null}
      </PageContainer>
    );
  if (page.kind === 'no_permission')
    return (
      <PageContainer pageTitle='Broadcasts'>
        <NoPermission />
      </PageContainer>
    );

  let rows: BroadcastSummary[];
  try {
    rows = await listBroadcasts(page.ctx);
  } catch (err) {
    if (err instanceof BroadcastError && err.code === 'MODULE_OFF')
      return (
        <PageContainer pageTitle='Broadcasts'>
          <ModuleOff />
        </PageContainer>
      );
    throw err;
  }

  const newButton = (
    <form action={createDraftAction}>
      <Button type='submit'>New broadcast</Button>
    </form>
  );

  return (
    <PageContainer
      pageTitle='Broadcasts'
      pageDescription='One email to a group of customers who agreed to hear from you'
      pageHeaderAction={rows.length ? newButton : undefined}
    >
      <SendingOffBanner on={page.sendingOn} />
      <FormNotice error={query.error} />
      {rows.length === 0 ? (
        <EmptyState
          title='No broadcasts yet'
          description='No broadcasts yet. Send your first email to a group of customers.'
          action={newButton}
        />
      ) : (
        <>
          <div className='hidden md:block'>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Reached</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell>
                      <Link
                        className='font-medium underline-offset-4 hover:underline'
                        href={`/dashboard/email/broadcasts/${b.id}`}
                      >
                        {b.name}
                      </Link>
                      <p className='text-muted-foreground text-sm'>{b.subject}</p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS_TONE[b.status]}>{STATUS_LABEL[b.status]}</Badge>
                    </TableCell>
                    <TableCell>{when(b)}</TableCell>
                    <TableCell>{reached(b)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <ul className='flex flex-col gap-3 md:hidden' aria-label='Broadcasts'>
            {rows.map((b) => (
              <li key={b.id} className='rounded-[var(--radius-card)] border bg-card p-4'>
                <div className='flex items-start justify-between gap-2'>
                  <Link
                    className='font-medium underline-offset-4 hover:underline'
                    href={`/dashboard/email/broadcasts/${b.id}`}
                  >
                    {b.name}
                  </Link>
                  <Badge variant={STATUS_TONE[b.status]}>{STATUS_LABEL[b.status]}</Badge>
                </div>
                <p className='text-muted-foreground mt-1 text-sm'>{b.subject}</p>
                <p className='mt-2 text-sm'>{when(b)}</p>
                <p className='text-sm'>{reached(b)}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </PageContainer>
  );
}
