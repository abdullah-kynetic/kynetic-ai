// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
import { agencyDateTime } from '@/components/agency/format';
import Link from 'next/link';
import PageContainer, { AgencyEmptyState, AgencyStatus } from '@/components/agency/page';
import { AgencySubmitButton as Button } from '@/components/agency/motion';
import { Initials } from '@/components/inbox/initials';
import { InboxShell, type InboxView } from '@/components/inbox/inbox-shell';
import { Bubble, BubbleContent } from '@/components/ui/bubble';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { agencyCaller } from '../caller';
import { listAgencyInbox, inboxFilter, type InboxRow } from '@/server/agency/inbox';
import { listAgencyLeads, getAgencyWorkspace } from '@/server/agency';
import { cn } from '@/lib/utils';
import { AgencyWorkspaceMissing } from '../workspace-missing';
import { logDmAction } from './actions';
export const dynamic = 'force-dynamic';

const STATUSES = [
  'received',
  'sent',
  'delivered',
  'failed',
  'queued',
  'bounced',
  'complained',
  'logged'
];

const composeHref = (contactId: string, channel: string) =>
  `/admin/sales/compose?contactId=${contactId}&channel=${channel === 'dm' ? 'sms' : channel}`;

function Message({ m }: { m: InboxRow }) {
  const out = m.direction === 'outbound';
  return (
    <article className='flex flex-col'>
      <Bubble align={out ? 'end' : 'start'}>
        <h3 className='text-xs font-medium'>{m.name}</h3>
        <BubbleContent tone={out ? 'out' : 'in'}>
          {m.subject && <p className='font-medium'>{m.subject}</p>}
          <p>{m.body}</p>
        </BubbleContent>
        <div
          className={cn(
            'text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs',
            out && 'justify-end'
          )}
        >
          <span>
            {m.channel.toUpperCase()} · {m.direction}
          </span>
          <time dateTime={m.at}>{agencyDateTime(m.at)}</time>
          <AgencyStatus value={m.status} />
          {m.channel !== 'dm' && (
            <Link
              className='tap-target text-primary-text underline underline-offset-4'
              href={composeHref(m.contact_id, m.channel)}
            >
              Compose reply
            </Link>
          )}
        </div>
      </Bubble>
    </article>
  );
}

export default async function Inbox({
  searchParams
}: {
  searchParams: Promise<{
    channel?: string;
    status?: string;
    contactId?: string;
    panel?: string;
  }>;
}) {
  const caller = await agencyCaller();
  if (!(await getAgencyWorkspace(caller)))
    return <AgencyWorkspaceMissing pageTitle='Agency inbox' />;
  const { panel, ...q } = await searchParams,
    parsed = inboxFilter.safeParse(Object.fromEntries(Object.entries(q).filter(([, v]) => v)));
  const filters = parsed.success ? parsed.data : {};
  const { contactId: selected, ...listFilters } = filters;
  const [rows, { leads }, chosen] = await Promise.all([
    listAgencyInbox(caller, listFilters),
    listAgencyLeads(caller),
    selected ? listAgencyInbox(caller, filters) : null
  ]);

  // One row per person, newest first: the rows already arrive in that order.
  const seen = new Set<string>();
  const people = rows.filter((m) => !seen.has(m.contact_id) && seen.add(m.contact_id));
  const url = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...listFilters, ...extra });
    return `/admin/sales/inbox?${p.toString()}`;
  };
  const view: InboxView = !selected ? 'list' : panel === 'details' ? 'details' : 'thread';
  const person = selected ? (chosen?.[0] ?? rows.find((m) => m.contact_id === selected)) : null;
  const lead = selected ? leads.find((l) => l.id === selected) : undefined;
  const shown = (chosen ?? rows).toReversed();

  const list = (
    <>
      <form className='flex flex-wrap items-end gap-2 border-b p-3'>
        <label
          htmlFor='inbox-channel'
          className='flex min-w-24 flex-1 flex-col gap-1 text-sm font-medium'
        >
          Channel
          <NativeSelect
            id='inbox-channel'
            name='channel'
            defaultValue={q.channel ?? ''}
            className='w-full'
          >
            <option value=''>All</option>
            {['sms', 'email', 'dm'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </label>
        <label
          htmlFor='inbox-status'
          className='flex min-w-24 flex-1 flex-col gap-1 text-sm font-medium'
        >
          Status
          <NativeSelect
            id='inbox-status'
            name='status'
            defaultValue={q.status ?? ''}
            className='w-full'
          >
            <option value=''>All</option>
            {STATUSES.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </NativeSelect>
        </label>
        <Button type='submit' variant='outline'>
          Filter
        </Button>
      </form>
      <div className='min-h-0 flex-1 overflow-y-auto'>
        {people.length ? (
          <ul aria-label='Conversations' className='divide-y'>
            {people.map((m) => (
              <li key={m.contact_id}>
                <Link
                  href={url({ contactId: m.contact_id })}
                  aria-current={selected === m.contact_id ? 'true' : undefined}
                  className={cn(
                    'hover:bg-muted focus-visible:ring-ring flex min-h-11 gap-2.5 px-3 py-2.5 outline-none focus-visible:ring-2 focus-visible:ring-inset',
                    selected === m.contact_id && 'bg-muted'
                  )}
                >
                  <Initials name={m.name} className={cn(selected === m.contact_id && 'bg-card')} />
                  <span className='flex min-w-0 flex-1 flex-col gap-0.5'>
                    <span className='flex items-center justify-between gap-2'>
                      <span className='truncate text-sm font-medium'>{m.name}</span>
                      <span className='text-muted-foreground shrink-0 text-xs'>
                        {m.channel.toUpperCase()}
                      </span>
                    </span>
                    <span className='text-muted-foreground truncate text-sm'>
                      {m.direction === 'outbound' ? 'You: ' : ''}
                      {m.body}
                    </span>
                    <span className='text-muted-foreground text-xs'>{agencyDateTime(m.at)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className='px-3'>
            <AgencyEmptyState
              title='No matching messages.'
              description='Try another filter, or record a synthetic DM to start the conversation history.'
            />
          </div>
        )}
      </div>
    </>
  );

  const conversation = (
    <>
      <div className='flex flex-wrap items-center gap-2 border-b p-3'>
        {selected && (
          <Link
            href={url({})}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              '@min-[42rem]:hidden'
            )}
          >
            Back to list
          </Link>
        )}
        <h2 className='min-w-0 flex-1 truncate text-base font-semibold'>
          {selected ? (person?.name ?? lead?.firstName ?? 'Conversation') : 'Latest messages'}
        </h2>
        {selected && (
          <Link
            href={url({ contactId: selected, panel: 'details' })}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              '@min-[58rem]:hidden'
            )}
          >
            Details
          </Link>
        )}
      </div>
      <div
        role='group'
        aria-label='Message history'
        // A scroll region has to take focus so the keyboard can scroll it.
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className='focus-visible:ring-ring flex min-h-40 flex-1 flex-col-reverse overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-inset'
      >
        <div className='flex shrink-0 flex-col gap-4 p-4'>
          {shown.length ? (
            shown.map((m) => <Message key={m.id} m={m} />)
          ) : (
            <p className='text-muted-foreground text-sm'>No messages to show.</p>
          )}
        </div>
      </div>
    </>
  );

  const details = (
    <>
      {selected && (
        <div className='flex flex-col gap-3 border-b p-4'>
          <Link
            href={url({ contactId: selected })}
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              '@min-[58rem]:hidden'
            )}
          >
            Back to conversation
          </Link>
          <p className='font-medium break-words'>{person?.name ?? lead?.firstName}</p>
          {lead ? (
            <dl className='flex flex-col gap-2 text-sm'>
              <div>
                <dt className='text-muted-foreground text-xs'>Email</dt>
                <dd className='break-words'>{lead.email ?? 'None on file'}</dd>
              </div>
              <div>
                <dt className='text-muted-foreground text-xs'>State</dt>
                <dd>{lead.state ?? 'Not recorded'}</dd>
              </div>
            </dl>
          ) : (
            <p className='text-muted-foreground text-sm'>No lead details to show.</p>
          )}
        </div>
      )}
      <form
        key={selected ?? 'all'}
        action={logDmAction}
        className='flex flex-col gap-3 p-4'
        id='log-dm'
      >
        <h2 className='text-sm font-semibold'>Log a DM manually</h2>
        <label htmlFor='inbox-contactId' className='flex flex-col gap-1 text-sm font-medium'>
          Prospect
          <NativeSelect
            id='inbox-contactId'
            name='contactId'
            required
            defaultValue={selected}
            className='w-full'
          >
            {leads.map((l) => (
              <option key={l.id} value={l.id}>
                {l.firstName}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label htmlFor='inbox-direction' className='flex flex-col gap-1 text-sm font-medium'>
          Direction
          <NativeSelect id='inbox-direction' name='direction' className='w-full'>
            <option>inbound</option>
            <option>outbound</option>
          </NativeSelect>
        </label>
        <label htmlFor='inbox-platform' className='flex flex-col gap-1 text-sm font-medium'>
          Platform
          <Input id='inbox-platform' name='platform' required maxLength={80} />
        </label>
        <label htmlFor='inbox-body' className='flex flex-col gap-1 text-sm font-medium'>
          Message
          <Textarea id='inbox-body' name='body' required maxLength={5000} />
        </label>
        <Button type='submit' disabled={!leads.length}>
          Save log
        </Button>
      </form>
    </>
  );

  return (
    <PageContainer
      pageTitle='Agency inbox'
      pageDescription='SMS, email, and manually recorded DMs. No DM account is connected.'
    >
      <Link href='/admin/prospecting' className='tap-target mb-3'>
        Agency dashboard
      </Link>
      <InboxShell
        view={view}
        list={list}
        thread={conversation}
        details={details}
        detailsLabel='Record a DM'
        listLabel='Conversation list'
        detailsBelowList
      />
    </PageContainer>
  );
}
