// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { headers } from 'next/headers';
import Link from 'next/link';
import { DocumentFolders } from '@/components/documents/document-folders';
import { DocumentGrid } from '@/components/documents/document-grid';
import { DocumentList } from '@/components/documents/document-list';
import { DocumentToolbar } from '@/components/documents/document-toolbar';
import { Icons } from '@/components/icons';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { documentsHref, documentsPage, documentsState, folderName } from '@/lib/documents-view';
import { cn } from '@/lib/utils';
import { contactsActorScope } from '@/server/contacts';
import { listTenantDocuments } from '@/server/documents';
import { getTenantTimezone } from '@/server/tasks';

export const dynamic = 'force-dynamic';

const VIEWS = [
  { view: 'grid', label: 'Grid', icon: Icons.gridView },
  { view: 'list', label: 'List', icon: Icons.listView }
] as const;

export default async function DocumentsPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const scope = await contactsActorScope(await headers());
  if (!scope)
    return (
      <PageContainer pageTitle='Documents' access={false}>
        {null}
      </PageContainer>
    );
  const [documents, timeZone, params] = await Promise.all([
    listTenantDocuments(scope.ctx, scope.actor),
    getTenantTimezone(scope.ctx),
    searchParams
  ]);
  const state = documentsState(params);
  const shown = documentsPage(documents, state);
  return (
    <PageContainer pageTitle='Documents' pageDescription='Files shared with your business'>
      {documents.length === 0 ? (
        <EmptyState
          title='No documents yet'
          description='Agreements, proposals and reports shared with your business will show here.'
        />
      ) : (
        <div className='flex min-w-0 flex-col gap-5'>
          <DocumentToolbar state={state} />
          <DocumentFolders
            folders={shown.folders}
            all={{ count: shown.found, newest: shown.newest }}
            state={state}
            timeZone={timeZone}
          />
          <section aria-labelledby='document-files' className='flex min-w-0 flex-col gap-3'>
            <div className='flex flex-wrap items-center justify-between gap-3'>
              <h3 id='document-files' className='text-lg font-medium'>
                {state.kind ? folderName(state.kind) : 'All documents'}
              </h3>
              <div role='group' aria-label='File view' className='flex gap-1'>
                {VIEWS.map(({ view, label, icon: Icon }) => (
                  <Link
                    key={view}
                    href={documentsHref(state, { view, page: shown.page })}
                    prefetch={false}
                    replace
                    scroll={false}
                    aria-current={state.view === view ? 'true' : undefined}
                    className={cn(
                      buttonVariants({ variant: 'outline' }),
                      state.view === view && 'bg-muted border-foreground'
                    )}
                  >
                    <Icon aria-hidden='true' />
                    {label}
                  </Link>
                ))}
              </div>
            </div>
            {shown.items.length === 0 ? (
              <EmptyState
                title='No documents match'
                description='Try another word or another folder.'
                action={
                  <Link
                    href={documentsHref(state, { q: '', kind: '' })}
                    prefetch={false}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    Show all documents
                  </Link>
                }
              />
            ) : state.view === 'list' ? (
              <DocumentList documents={shown.items} timeZone={timeZone} />
            ) : (
              <DocumentGrid documents={shown.items} timeZone={timeZone} />
            )}
            {shown.pages > 1 ? (
              <nav
                aria-label='Document pages'
                className='flex flex-wrap items-center justify-between gap-3'
              >
                <p className='text-muted-foreground text-sm'>
                  Showing {shown.from.toLocaleString('en-US')} to {shown.to.toLocaleString('en-US')}{' '}
                  of {shown.total.toLocaleString('en-US')}
                </p>
                <div className='flex gap-2'>
                  {shown.page > 1 ? (
                    <Link
                      href={documentsHref(state, { page: shown.page - 1 })}
                      prefetch={false}
                      className={buttonVariants({ variant: 'outline' })}
                    >
                      Previous
                    </Link>
                  ) : null}
                  {shown.page < shown.pages ? (
                    <Link
                      href={documentsHref(state, { page: shown.page + 1 })}
                      prefetch={false}
                      className={buttonVariants({ variant: 'outline' })}
                    >
                      Next
                    </Link>
                  ) : null}
                </div>
              </nav>
            ) : null}
          </section>
        </div>
      )}
    </PageContainer>
  );
}
