import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table';
import { ForbiddenError } from '@/server/auth';
import { AppError } from '@/server/errors';
import { canEditForms, listSubmissionsForForm, type SubmissionRow } from '@/server/forms';
import { SUBMISSION_STATUSES } from '@/server/forms/submissions';
import { ModuleDisabledError } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { FormsOff } from '../../forms-off';
import { FileLink, ReplayButton } from './submission-controls';

// SPEC-5-03 section 10: what came in through one form, with replay for failed ones and file links.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Form submissions',
  robots: { index: false, follow: false }
};

const STATUS: Record<
  SubmissionRow['status'],
  { label: string; tone: 'success' | 'info' | 'neutral' | 'warning' | 'error' }
> = {
  received: { label: 'Received', tone: 'info' },
  processed: { label: 'Added as a lead', tone: 'success' },
  failed: { label: 'Failed', tone: 'error' },
  spam_dropped: { label: 'Held as spam', tone: 'neutral' },
  consent_error: { label: 'Consent problem', tone: 'warning' }
};

const ERROR_TEXT: Record<string, string> = {
  MODULE_DISABLED: 'Leads were switched off when it came in.',
  PROCESSING_FAILED: 'It could not be turned into a lead.',
  tenant_cap: 'It came in after the daily limit was reached.'
};

const SCAN_TEXT: Record<string, string> = {
  pending: 'being checked',
  infected: 'blocked: unsafe',
  scan_failed: 'blocked: could not be checked'
};

const when = (d: Date) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(d);

type SearchParams = { status?: string; before?: string };

export default async function SubmissionsPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const [{ id }, query, cookieStore, requestHeaders] = await Promise.all([
    params,
    searchParams,
    cookies(),
    headers()
  ]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) {
    return (
      <PageContainer pageTitle='Form submissions' access={false}>
        {null}
      </PageContainer>
    );
  }
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  const status = (SUBMISSION_STATUSES as readonly string[]).includes(query.status ?? '')
    ? query.status
    : undefined;
  let data;
  try {
    data = await listSubmissionsForForm(ctx, id, { status, before: query.before });
  } catch (err) {
    if (err instanceof ModuleDisabledError) return <FormsOff />;
    if (err instanceof ForbiddenError) {
      return (
        <PageContainer pageTitle='Form submissions' access={false}>
          {null}
        </PageContainer>
      );
    }
    if (err instanceof AppError && err.code === 'NOT_FOUND') notFound();
    throw err;
  }
  const canReplay = canEditForms(shell.role);
  const base = `/dashboard/leads/forms/${id}/submissions`;
  const last = data.rows[data.rows.length - 1];

  return (
    <PageContainer
      pageTitle={`${data.formName}: submissions`}
      pageDescription='Every answer sent through this form, newest first'
      pageHeaderAction={
        <Link className='underline' href={`/dashboard/leads/forms/${id}`}>
          Edit form
        </Link>
      }
    >
      <nav aria-label='Filter by status' className='flex flex-wrap gap-2'>
        <Link
          className='rounded-md border px-3 py-2 text-sm'
          aria-current={!status ? 'page' : undefined}
          href={base}
        >
          All
        </Link>
        {SUBMISSION_STATUSES.map((s) => (
          <Link
            key={s}
            className='rounded-md border px-3 py-2 text-sm'
            aria-current={status === s ? 'page' : undefined}
            href={`${base}?status=${s}`}
          >
            {STATUS[s].label}
          </Link>
        ))}
      </nav>
      <div className='mt-4'>
        {!data.rows.length ? (
          <EmptyState
            title={status ? 'Nothing with this status' : 'No submissions yet'}
            description={
              status
                ? 'Try another status.'
                : 'When someone sends this form, it shows here and becomes a lead.'
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Sent</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Files</TableHead>
                <TableHead>
                  <span className='sr-only'>Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{when(r.createdAt)}</TableCell>
                  <TableCell>
                    {r.contactId ? (
                      <Link className='underline' href={`/dashboard/leads/contacts/${r.contactId}`}>
                        {r.name ?? r.phone ?? r.email ?? 'Contact'}
                      </Link>
                    ) : (
                      (r.name ?? r.phone ?? r.email ?? 'No name given')
                    )}
                    {r.phone && r.name ? (
                      <span className='text-muted-foreground block text-xs'>{r.phone}</span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                    {r.errorCode ? (
                      <span className='text-muted-foreground block text-xs'>
                        {ERROR_TEXT[r.errorCode] ?? r.errorCode}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {r.files.length ? (
                      <ul className='grid gap-1'>
                        {r.files.map((f) => (
                          <li key={f.id}>
                            {f.purged ? (
                              <span className='text-muted-foreground text-sm'>
                                Removed after 90 days
                              </span>
                            ) : SCAN_TEXT[f.scanStatus] ? (
                              <span className='text-sm'>
                                {f.name ?? 'File'} ({SCAN_TEXT[f.scanStatus]})
                              </span>
                            ) : (
                              <FileLink fileId={f.id} name={f.name ?? 'File'} />
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className='text-muted-foreground text-sm'>None</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.status === 'failed' && canReplay ? (
                      <ReplayButton formId={id} submissionId={r.id} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {data.hasMore && last ? (
        <p className='mt-4'>
          <Link
            className='underline'
            href={`${base}?${new URLSearchParams({
              ...(status ? { status } : {}),
              before: last.createdAt.toISOString()
            })}`}
          >
            Older submissions
          </Link>
        </p>
      ) : null}
    </PageContainer>
  );
}
