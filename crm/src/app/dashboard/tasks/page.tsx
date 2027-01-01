import { currentTime } from '@/components/timeline/format';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { AddTask } from '@/components/tasks/add-task';
import { listView } from '@/components/tasks/list';
import { presentTasks } from '@/components/tasks/present';
import { readTaskView, taskHref, type RawSearchParams } from '@/components/tasks/search-params';
import { TasksScreen } from '@/components/tasks/tasks-screen';
import { NoAccess } from '@/components/ui/states';
import { moduleSatisfied } from '@/server/modules/keys';
import { loadShellContext } from '@/server/shell';
import { getTenantTimezone, listAssignees, listMyTasks } from '@/server/tasks';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

export const metadata: Metadata = {
  title: 'My Tasks',
  robots: { index: false, follow: false }
};

const PATH = '/dashboard/leads/tasks';

// My Tasks (M3-02; PRD F-20): open tasks as a filtered table or grouped Overdue, Today, Upcoming.
// CRM Lite.
export default async function TasksPage({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const [sp, cookieStore, requestHeaders] = await Promise.all([searchParams, cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) notFound();
  // The service refuses without the module too; this keeps the page from erroring for a tenant without it.
  const enabled = { keys: new Set(shell.modules.keys), crmLevel: shell.modules.crmLevel };
  if (!moduleSatisfied(enabled, { module: 'crm', level: 'lite' })) {
    return (
      <PageContainer pageTitle='My Tasks'>
        <NoAccess
          title='Tasks are not part of your plan'
          description='Ask your Kynetic contact about adding the CRM.'
        />
      </PageContainer>
    );
  }

  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  const view = readTaskView(sp);
  const { scope } = view;
  const at = currentTime();
  const [timezone, assignees, mine] = await Promise.all([
    getTenantTimezone(ctx),
    listAssignees(ctx),
    listMyTasks(ctx, { scope }, { now: at })
  ]);

  const list = listView(mine, view);
  const { dueLocal, dueText } = presentTasks(list.rows, timezone, at);
  const pageHref = (page: number) => taskHref(PATH, sp, { page: String(page) });

  return (
    <PageContainer
      pageTitle='My Tasks'
      pageDescription={scope === 'all' ? 'Every open task on the team.' : 'Your open follow-ups.'}
      pageHeaderAction={
        <>
          <Link
            className='text-primary-text inline-flex min-h-11 items-center text-sm underline-offset-4 hover:underline'
            href={taskHref(PATH, sp, { scope: scope === 'all' ? null : 'all', page: null })}
          >
            {scope === 'all' ? 'Show only mine' : 'Show the whole team'}
          </Link>
          <AddTask assignees={assignees} timezone={timezone} currentUserId={shell.user.id} />
        </>
      }
    >
      <TasksScreen
        view={view.view}
        rows={list.rows}
        open={list.open}
        total={list.total}
        page={list.page}
        pageCount={list.pageCount}
        perPage={view.perPage}
        counts={{ status: list.statusCounts, priority: list.priorityCounts }}
        groupTotals={list.groupTotals}
        assignees={assignees}
        timezone={timezone}
        currentUserId={shell.user.id}
        dueLocal={dueLocal}
        dueText={dueText}
        hrefs={{
          table: taskHref(PATH, sp, { view: null, page: null }),
          groups: taskHref(PATH, sp, { view: 'groups', page: null }),
          previous: list.page > 1 ? pageHref(list.page - 1) : null,
          next: list.page < list.pageCount ? pageHref(list.page + 1) : null,
          clear: taskHref(PATH, sp, { title: null, status: null, priority: null, page: null })
        }}
      />
    </PageContainer>
  );
}
