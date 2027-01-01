import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { ContactDetails } from '@/components/inbox/contact-details';
import { Initials } from '@/components/inbox/initials';
import { InboxShell, type InboxView } from '@/components/inbox/inbox-shell';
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
import { getContactDetail } from '@/server/contacts/detail';
import { contactsScope } from '@/server/contacts/scope';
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

const tabClass = (active: boolean) =>
  cn(
    'inline-flex min-h-11 items-center justify-center border-b-2 px-3 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
    active ? 'border-primary font-semibold' : 'border-transparent text-muted-foreground'
  );

/** The details column reads through the contacts permission; without it the column says so. */
async function loadDetails(requestHeaders: Headers, contactId: string) {
  try {
    const scope = await contactsScope(requestHeaders);
    return scope ? await getContactDetail(scope, contactId) : null;
  } catch {
    return null;
  }
}

// SPEC-1-07: the inbox (default) and the old messages log as two tabs of one page.
export default async function MessagesPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const view = first(params.view) === 'log' ? 'log' : 'inbox';
  const tabs = (phoneHidden: boolean) => (
    <nav
      aria-label='Messages views'
      className={cn('flex gap-1 border-b', phoneHidden && 'max-md:hidden')}
    >
      {(['inbox', 'log'] as const).map((v) => (
        <Link
          key={v}
          href={v === 'inbox' ? '?' : '?view=log'}
          aria-current={view === v ? 'page' : undefined}
          className={tabClass(view === v)}
        >
          {v === 'inbox' ? 'Inbox' : 'Log'}
        </Link>
      ))}
    </nav>
  );
  if (view === 'log') {
    return <MessageLogView searchParams={searchParams} tabs={tabs(false)} />;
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
  const contactId = selectedKey && 'contactId' in selectedKey ? selectedKey.contactId : null;
  const [templates, members, compose, detail] = await Promise.all([
    listTemplates(ctx),
    listAssignees(ctx),
    contactId ? getComposeState(ctx, contactId).catch(() => null) : null,
    contactId ? loadDetails(requestHeaders, contactId) : null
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

  const cursor = first(params.cursor);
  const url = (extra: Record<string, string>) => {
    const p = new URLSearchParams(extra);
    if (filter !== 'all') p.set('filter', filter);
    return `?${p.toString()}`;
  };
  // Keeping the cursor keeps an older conversation in the list, with its status and assignee.
  const at: Record<string, string> = cursor ? { cursor } : {};
  const href = (key: string) => url({ thread: key, ...at });
  const showDetails = first(params.panel) === 'details';
  const inboxView: InboxView = !selectedKey ? 'list' : showDetails ? 'details' : 'thread';
  const title = thread?.contactName ?? thread?.unknownNumber ?? 'Conversation';

  const list = (
    <>
      <div className='flex flex-wrap border-b px-1' role='group' aria-label='Filter conversations'>
        {THREAD_FILTERS.map((f) => (
          <Link
            key={f}
            href={f === 'all' ? '?' : `?filter=${f}`}
            aria-current={filter === f ? 'true' : undefined}
            className={cn(tabClass(filter === f), 'min-w-11 flex-1 px-1')}
          >
            {FILTER_LABEL[f]}
          </Link>
        ))}
      </div>
      {page.rows.length === 0 ? (
        <div className='p-3'>
          <EmptyState
            title={filter === 'all' ? 'No texts yet' : 'No matching conversations'}
            description={
              filter === 'all'
                ? 'When someone texts your business number, it shows here.'
                : 'Try a different filter.'
            }
          />
        </div>
      ) : (
        <>
          <ThreadKeys />
          <ThreadList
            rows={page.rows}
            selected={selectedParam}
            hrefFor={href}
            more={Boolean(page.nextCursor || cursor)}
            footer={
              page.nextCursor ? (
                <div className='flex justify-center p-3'>
                  <Link
                    href={url({ cursor: page.nextCursor })}
                    className={cn(buttonVariants({ variant: 'outline' }))}
                  >
                    Older conversations
                  </Link>
                </div>
              ) : null
            }
          />
        </>
      )}
    </>
  );

  const conversation =
    thread && selectedKey ? (
      <>
        <div className='flex items-center gap-2 border-b p-3'>
          <Link
            href={url(at)}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              '@min-[42rem]:hidden'
            )}
          >
            Back to list
          </Link>
          <Initials name={title} className='max-sm:hidden' />
          <h2 className='min-w-0 flex-1 truncate text-base font-semibold'>{title}</h2>
          <Link
            href={url({ thread: selectedParam!, ...at, panel: 'details' })}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              '@min-[58rem]:hidden'
            )}
          >
            Details
          </Link>
        </div>
        <ThreadActions
          threadKey={selectedKey}
          status={row?.status ?? 'open'}
          assigneeUserId={row?.assigneeUserId ?? null}
          snoozedUntil={row?.snoozedUntil ?? null}
          members={members}
        />
        {/* Reversed so a long conversation opens at its newest message with no script. */}
        <div
          role='group'
          aria-label='Message history'
          // A scroll region has to take focus so the keyboard can scroll it.
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className='focus-visible:ring-ring flex min-h-40 flex-1 flex-col-reverse overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset'
        >
          <div className='shrink-0'>
            <ThreadView messages={thread.messages} mediaViewing={getEnv().MMS_VIEW_ENABLED} />
          </div>
        </div>
        <ReplyBox threadKey={selectedKey} templates={templates} disabledReason={disabledReason} />
      </>
    ) : (
      <p className='text-muted-foreground m-auto p-6 text-sm'>Pick a conversation to read it.</p>
    );

  const details =
    thread && selectedKey ? (
      <>
        <div className='border-b p-3 @min-[58rem]:hidden'>
          <Link
            href={url({ thread: selectedParam!, ...at })}
            className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
          >
            Back to conversation
          </Link>
        </div>
        {detail ? (
          <ContactDetails detail={detail} />
        ) : (
          <p className='text-muted-foreground p-4 text-sm'>
            {contactId
              ? 'Contact details are not available.'
              : 'This number is not linked to a contact.'}
          </p>
        )}
      </>
    ) : null;

  return (
    <PageContainer pageTitle='Messages' pageDescription='Read and answer texts from your customers'>
      {tabs(Boolean(selectedKey))}
      <AutoRefresh />
      <InboxShell view={inboxView} list={list} thread={conversation} details={details} />
    </PageContainer>
  );
}
