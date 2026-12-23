import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { AutoRefresh } from '@/components/inbox/auto-refresh';
import { ReplyBox } from '@/components/inbox/reply-box';
import { ThreadActions } from '@/components/inbox/thread-actions';
import { ThreadKeys } from '@/components/inbox/thread-keys';
import { ThreadList } from '@/components/inbox/thread-list';
import { ThreadView } from '@/components/inbox/thread-view';
import {
  THREAD_FILTERS,
  getThread,
  listAssignees,
  listTemplates,
  listThreads,
  threadKeySchema,
  type ThreadFilter,
  type ThreadKey,
  type ThreadPage
} from '@/server/inbox';
import { getEnv } from '@/server/env';
import { getComposeState } from '@/server/messaging';
import { ModuleDisabledError } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import { cn } from '@/lib/utils';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MessageLogView, type SearchParams } from './log-view';

export const metadata: Metadata = { title: 'Messages' };
export const dynamic = 'force-dynamic';

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const FILTER_LABEL: Record<ThreadFilter, string> = {
  all: 'All',
  unread: 'Unread',
  mine: 'Mine',
  open: 'Open',
  closed: 'Closed'
};

function parseKey(raw: string | undefined): ThreadKey | null {
  if (!raw) return null;
  const candidate =
    raw.startsWith('+') || raw.startsWith(' ')
      ? { e164: `+${raw.trim().replace(/^\+/, '')}` }
      : { contactId: raw };
  const r = threadKeySchema.safeParse(candidate);
  return r.success ? r.data : null;
}

// SPEC-1-07: the inbox (default) and the old messages log as two tabs of one page.
export default async function MessagesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const view = first(params.view) === 'log' ? 'log' : 'inbox';
  const tabs = (
    <nav aria-label='Messages views' className='mb-4 flex gap-2'>
      {(['inbox', 'log'] as const).map((v) => (
        <Link
          key={v}
          href={v === 'inbox' ? '?' : '?view=log'}
          aria-current={view === v ? 'page' : undefined}
          className={cn(buttonVariants({ variant: view === v ? 'default' : 'outline' }))}
        >
          {v === 'inbox' ? 'Inbox' : 'Log'}
        </Link>
      ))}
    </nav>
  );
  if (view === 'log') {
    return (
      <>
        <div className='px-4 pt-4 md:px-6'>{tabs}</div>
        <MessageLogView searchParams={searchParams} />
      </>
    );
  }

  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) {
    return (
      <PageContainer pageTitle='Messages'>
        <EmptyState
          title='Pick a client first'
          description='The inbox shows one client at a time.'
        />
      </PageContainer>
    );
  }
  const readOnly = Boolean(shell.viewAs?.readOnly);
  const ctx = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role,
    readOnly
  };
  const filter = (THREAD_FILTERS as readonly string[]).includes(first(params.filter) ?? '')
    ? (first(params.filter) as ThreadFilter)
    : 'all';
  const selectedKey = parseKey(first(params.thread));
  const selectedParam = selectedKey
    ? 'contactId' in selectedKey
      ? selectedKey.contactId
      : selectedKey.e164
    : null;

  let page: ThreadPage;
  try {
    page = await listThreads(ctx, { filter, cursor: first(params.cursor) });
  } catch (e) {
    if (e instanceof ModuleDisabledError) {
      return (
        <PageContainer pageTitle='Messages'>
          <EmptyState
            title='Messaging is not part of your plan'
            description='Ask your Kynetic contact to switch it on.'
          />
        </PageContainer>
      );
    }
    return (
      <PageContainer pageTitle='Messages'>
        <EmptyState title='Could not load messages' description='Try again in a moment.' />
      </PageContainer>
    );
  }

  const thread = selectedKey ? await getThread(ctx, selectedKey, { markRead: !readOnly }) : null;
  const row = page.rows.find((r) => r.threadKey === selectedParam);
  const [templates, members, compose] = await Promise.all([
    listTemplates(ctx),
    listAssignees(ctx),
    selectedKey && 'contactId' in selectedKey
      ? getComposeState(ctx, selectedKey.contactId).catch(() => null)
      : null
  ]);
  const smsState = compose?.find((c) => c.channel === 'sms');
  const disabledReason = !selectedKey
    ? null
    : !('contactId' in selectedKey)
      ? 'Link this number to a contact before replying.'
      : readOnly
        ? 'You are viewing this account read only.'
        : smsState && !smsState.canSend
          ? (smsState.message ?? 'Sending is switched off for now.')
          : null;

  const href = (key: string) => {
    const p = new URLSearchParams({ thread: key });
    if (filter !== 'all') p.set('filter', filter);
    return `?${p.toString()}`;
  };
  const showThread = Boolean(selectedKey);

  return (
    <PageContainer pageTitle='Messages' pageDescription='Read and answer texts from your customers'>
      {tabs}
      <AutoRefresh />
      <div className='mb-3 flex flex-wrap gap-2' role='group' aria-label='Filter conversations'>
        {THREAD_FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? '?' : `?filter=${f}`}
            aria-current={filter === f ? 'true' : undefined}
            className={cn(
              buttonVariants({
                variant: filter === f ? 'secondary' : 'outline',
                size: 'sm'
              })
            )}
          >
            {FILTER_LABEL[f]}
          </Link>
        ))}
      </div>
      <div className='grid min-h-[60vh] rounded-lg border md:grid-cols-[22rem_1fr]'>
        <section
          aria-label='Conversation list'
          className={cn('overflow-y-auto md:border-r', showThread && 'hidden md:block')}
        >
          {page.rows.length === 0 ? (
            <EmptyState
              title={filter === 'all' ? 'No texts yet' : 'No matching conversations'}
              description={
                filter === 'all'
                  ? 'When someone texts your business number, it shows here.'
                  : 'Try a different filter.'
              }
            />
          ) : (
            <>
              <ThreadKeys />
              <ThreadList rows={page.rows} selected={selectedParam} hrefFor={href} />
              {page.nextCursor && (
                <div className='flex justify-center p-3'>
                  <Link
                    href={`?${new URLSearchParams({ ...(filter !== 'all' ? { filter } : {}), cursor: page.nextCursor }).toString()}`}
                    className={buttonVariants({ variant: 'outline' })}
                  >
                    Older conversations
                  </Link>
                </div>
              )}
            </>
          )}
        </section>
        <section
          aria-label='Conversation'
          className={cn('flex flex-col', !showThread && 'hidden md:flex')}
        >
          {thread && selectedKey ? (
            <>
              <div className='flex items-center gap-2 border-b p-3'>
                <Link
                  href={filter === 'all' ? '?' : `?filter=${filter}`}
                  className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'md:hidden')}
                >
                  Back to list
                </Link>
                <h2 className='truncate text-base font-semibold'>
                  {thread.contactName ?? thread.unknownNumber ?? 'Conversation'}
                </h2>
              </div>
              <ThreadActions
                threadKey={selectedKey}
                status={row?.status ?? 'open'}
                assigneeUserId={row?.assigneeUserId ?? null}
                snoozedUntil={row?.snoozedUntil ?? null}
                members={members}
              />
              <div className='flex-1 overflow-y-auto'>
                <ThreadView messages={thread.messages} mediaViewing={getEnv().MMS_VIEW_ENABLED} />
              </div>
              <ReplyBox
                threadKey={selectedKey}
                templates={templates}
                disabledReason={disabledReason}
              />
            </>
          ) : (
            <p className='text-muted-foreground m-auto p-6 text-sm'>
              Pick a conversation to read it.
            </p>
          )}
        </section>
      </div>
    </PageContainer>
  );
}
