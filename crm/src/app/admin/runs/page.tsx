/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable table regions must be keyboard focusable (WCAG 2.1.1) */
import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { EmptyState } from '@/components/ui/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { RunStatus, formatDuration } from '@/components/runs/run-status';
import { decideAdminAccess } from '@/server/admin';
import { RUN_STATUSES, listRuns, runsQuerySchema, type RunsPage } from '@/server/runs-admin';

export const metadata = { title: 'Runs' };
export const dynamic = 'force-dynamic';

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const when = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'medium'
});

// O-1 staff screen: every recorded run across clients, newest first. Filters are plain GET links.
export default async function RunsPage({ searchParams }: { searchParams: SearchParams }) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const params = await searchParams;
  const parsed = runsQuerySchema.safeParse({
    status: first(params.status) || undefined,
    kind: first(params.kind) || undefined,
    tenantId: first(params.tenant) || undefined,
    search: first(params.q) || undefined,
    before: first(params.before) || undefined
  });
  const query = parsed.success ? parsed.data : {};

  let page: RunsPage | null = null;
  try {
    page = await listRuns({ userId: access.user.id, role: access.role }, query);
  } catch {
    page = null;
  }

  const filtered = Boolean(query.status || query.kind || query.tenantId || query.search);
  const next = new URLSearchParams();
  if (query.status) next.set('status', query.status);
  if (query.kind) next.set('kind', query.kind);
  if (query.tenantId) next.set('tenant', query.tenantId);
  if (query.search) next.set('q', query.search);
  if (page?.nextCursor) next.set('before', page.nextCursor);

  return (
    <PageContainer
      pageTitle='Runs'
      pageDescription='Every webhook, job and send we recorded, with what happened'
    >
      <form method='get' aria-label='Filter runs' className='mb-4 flex flex-wrap items-end gap-3'>
        <div className='flex flex-col gap-1 text-sm font-medium'>
          <label htmlFor='runs-status'>Status</label>
          <NativeSelect id='runs-status' name='status' defaultValue={query.status ?? ''}>
            <option value=''>All</option>
            {RUN_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className='flex flex-col gap-1 text-sm font-medium'>
          <label htmlFor='runs-kind'>Kind</label>
          <Input
            id='runs-kind'
            name='kind'
            defaultValue={query.kind ?? ''}
            placeholder='webhook.twilio.inbound'
          />
        </div>
        <div className='flex flex-col gap-1 text-sm font-medium'>
          <label htmlFor='runs-q'>Correlation id, run id or external id</label>
          <Input id='runs-q' name='q' defaultValue={query.search ?? ''} />
        </div>
        <Button type='submit' variant='outline'>
          Apply
        </Button>
      </form>
      {page === null ? (
        <EmptyState title='Could not load runs' description='Try again in a moment.' />
      ) : page.rows.length === 0 ? (
        <EmptyState
          title='No runs match'
          description={
            filtered ? 'Try a different filter.' : 'Run recording is off or nothing has run yet.'
          }
        />
      ) : (
        <>
          <Table scrollLabel='Runs'>
            <caption className='sr-only'>Runs, newest first</caption>
            <TableHeader>
              <TableRow>
                <TableHead scope='col'>Started</TableHead>
                <TableHead scope='col'>Kind</TableHead>
                <TableHead scope='col'>Client</TableHead>
                <TableHead scope='col'>Status</TableHead>
                <TableHead scope='col'>Duration</TableHead>
                <TableHead scope='col'>Cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className='whitespace-nowrap'>
                    <Link
                      href={`/admin/runs/${r.id}`}
                      className='inline-flex min-h-11 items-center underline'
                    >
                      <time dateTime={r.startedAt}>{when.format(new Date(r.startedAt))}</time>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className='font-medium'>{r.kind}</div>
                    {r.error && (
                      <div className='text-muted-foreground max-w-md truncate text-xs'>
                        {r.error}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{r.tenantName}</TableCell>
                  <TableCell>
                    <RunStatus status={r.status} />
                    {r.attempt > 1 && (
                      <span className='text-muted-foreground ml-2 text-xs'>
                        attempt {r.attempt}
                      </span>
                    )}
                  </TableCell>
                  <TableCell>{formatDuration(r.durationMs)}</TableCell>
                  <TableCell>
                    {(r.costCents / 100).toLocaleString('en-US', {
                      style: 'currency',
                      currency: 'USD'
                    })}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {page.nextCursor && (
            <div className='mt-4 flex justify-center'>
              <Link href={`?${next.toString()}`} className={buttonVariants({ variant: 'outline' })}>
                Older runs
              </Link>
            </div>
          )}
        </>
      )}
    </PageContainer>
  );
}
