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
import { canEditForms, listForms } from '@/server/forms';
import { ModuleDisabledError } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FormsOff } from './forms-off';
import { NewForm } from './new-form';

// SPEC-5-01 section 10: the list of a business's lead forms.

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Forms', robots: { index: false, follow: false } };

const dateLabel = (d: Date) =>
  new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);

export default async function FormsPage() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) {
    return (
      <PageContainer pageTitle='Forms' access={false}>
        {null}
      </PageContainer>
    );
  }
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  let data;
  try {
    data = await listForms(ctx);
  } catch (err) {
    if (err instanceof ModuleDisabledError) return <FormsOff />;
    if (err instanceof ForbiddenError) {
      return (
        <PageContainer pageTitle='Forms' access={false}>
          {null}
        </PageContainer>
      );
    }
    throw err;
  }
  const canEdit = canEditForms(shell.role);

  return (
    <PageContainer
      pageTitle='Forms'
      pageDescription='Lead forms for your website. Each answer becomes a contact.'
      pageHeaderAction={canEdit && data.rows.length ? <NewForm /> : undefined}
    >
      {!canEdit ? (
        <p role='status' className='mb-4 rounded-md border p-3 text-sm'>
          You can look at forms but not change them. Ask the owner if something needs to change.
        </p>
      ) : null}
      {!data.rows.length ? (
        <EmptyState
          title='No forms yet'
          description='No forms yet. Start from the remodeler lead form.'
          action={canEdit ? <NewForm label='Start from the remodeler lead form' /> : undefined}
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Form</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Live version</TableHead>
              <TableHead className='text-right'>Last 30 days</TableHead>
              <TableHead>Updated</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.rows.map((f) => (
              <TableRow key={f.id}>
                <TableCell>
                  <Link className='font-medium underline' href={`/dashboard/leads/forms/${f.id}`}>
                    {f.name}
                  </Link>
                </TableCell>
                <TableCell>
                  <Badge variant={f.status === 'published' ? 'success' : 'neutral'}>
                    {f.status === 'published' ? 'Live' : 'Draft'}
                  </Badge>
                  {f.status === 'published' && f.draftVersion ? (
                    <span className='text-muted-foreground ml-2 text-xs'>Unpublished changes</span>
                  ) : null}
                </TableCell>
                <TableCell>
                  {f.publishedVersion ? `Version ${f.publishedVersion}` : 'None'}
                </TableCell>
                <TableCell className='text-right'>
                  <Link
                    className='underline'
                    href={`/dashboard/leads/forms/${f.id}/submissions`}
                    aria-label={`${f.submissions30d} submissions to ${f.name} in the last 30 days`}
                  >
                    {f.submissions30d}
                  </Link>
                </TableCell>
                <TableCell>{dateLabel(f.updatedAt)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </PageContainer>
  );
}
