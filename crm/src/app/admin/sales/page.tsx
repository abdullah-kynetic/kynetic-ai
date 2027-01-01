import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getAgencyWorkspace } from '@/server/agency';
import { COLUMN_LABELS, PIPELINE_COLUMNS, loadSalesSide } from '@/server/agency/pipeline';
import { agencyCaller } from '../agency/caller';
import { loadClientRows } from '../clients/rows';
import { StartViewAsForm } from '../view-as/start-form';
import { AGENCY_SYNTHETIC_SLUG } from '@/server/agency/constants';
import { ViewSwitch } from '@/features/pipeline/board/view-switch';
import { readBoardView, type RawSearchParams } from '@/features/pipeline/board/search-params';
import type { AgencyRow } from './agency-table';
import { AgencyTableView } from './agency-table-view';
import { cn } from '@/lib/utils';
import { ColumnWindow, PipelineCard, PipelineColumn, PipelineDnd } from './pipeline-dnd';
import { CloseLinkButton } from './close-link-button';
import { listUpcomingAuditCalls } from '@/server/agency/close-call';
import { sendInviteAction, setDealColumnAction, startBuildingAction } from './actions';

/** Lets a long action label wrap inside a narrow board card. */
const wrapLabel = 'h-auto min-h-9 w-full py-1.5 whitespace-normal pointer-coarse:min-h-11';

export const dynamic = 'force-dynamic';

const CLIENT_COLUMN: Record<string, 'proposal' | 'building' | 'testing' | 'live'> = {
  proposal: 'proposal',
  building: 'building',
  testing: 'testing',
  live: 'live',
  at_risk: 'live'
};

/** Everyone in contact, on one board: Audit pending, Proposal, then the client stages. */
const INVITE_NOTE: Record<string, string> = {
  sent: 'Invite sent. The link works once and expires in 7 days.',
  not_connected: 'Email delivery is not connected yet, so the invite was not sent.',
  failed: 'The invite could not be sent. Try again.'
};

export default async function PipelinePage({
  searchParams
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const invite = typeof params.invite === 'string' ? params.invite : undefined;
  const view = readBoardView(params);
  const caller = await agencyCaller();
  const workspace = await getAgencyWorkspace(caller);
  const [{ rows, user }, sales] = await Promise.all([
    loadClientRows(),
    workspace ? loadSalesSide(caller) : Promise.resolve({ deals: [], leadRows: [] })
  ]);
  const canMove = user.kyneticRole === 'admin';
  const auditCalls = workspace ? await listUpcomingAuditCalls(caller).catch(() => []) : [];
  const clients = rows.filter(
    (r) => r.slug !== AGENCY_SYNTHETIC_SLUG && !r.isDemo && r.stage in CLIENT_COLUMN
  );
  const createHref = (d: (typeof sales.deals)[number]) =>
    `/admin/clients/new?deal=${d.dealId}&name=${encodeURIComponent(d.name)}&email=${encodeURIComponent(d.email ?? '')}`;
  const tableRows: AgencyRow[] = PIPELINE_COLUMNS.flatMap((column, stageOrder) => [
    ...sales.deals
      .filter((d) => d.column === column)
      .map((d): AgencyRow => ({
        kind: 'deal',
        id: d.dealId,
        column,
        createHref: createHref(d),
        name: d.name,
        email: d.email,
        stage: COLUMN_LABELS[column],
        stageOrder
      })),
    ...clients
      .filter((c) => CLIENT_COLUMN[c.stage] === column)
      .map((c): AgencyRow => ({
        kind: 'client',
        id: c.tenantId,
        column,
        name: c.name,
        email: null,
        stage: c.stage === 'at_risk' ? 'At risk' : COLUMN_LABELS[column],
        stageOrder,
        href: `/admin/clients/${c.tenantId}/build`
      }))
  ]);
  return (
    <div className='flex min-w-0 flex-col gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <p className='text-muted-foreground min-w-0 text-[15px]'>
          Everyone you are in contact with. People who have not answered, or said no, are on the{' '}
          <Link className='underline tap-target' href='/admin/sales/leads'>
            Leads tab
          </Link>
          .
        </p>
        <ViewSwitch />
      </div>
      {invite && INVITE_NOTE[invite] && (
        <p role='status' className='bg-secondary rounded-lg p-3 text-sm'>
          {INVITE_NOTE[invite]}
        </p>
      )}
      {auditCalls.length > 0 && (
        <section aria-label='Audit calls coming up' className='bg-card rounded-lg border p-4'>
          <h3 className='text-base font-medium'>Audit calls coming up</h3>
          <ul className='mt-2 divide-y'>
            {auditCalls.map((call) => (
              <li
                key={call.appointmentId}
                className='flex flex-wrap items-center justify-between gap-3 py-2'
              >
                <span className='min-w-0 text-sm'>
                  {call.name}
                  <span className='text-muted-foreground'>
                    {' '}
                    ·{' '}
                    {new Intl.DateTimeFormat('en-US', {
                      timeZone: 'America/Los_Angeles',
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit'
                    }).format(new Date(call.startsAt))}{' '}
                    Pacific
                  </span>
                </span>
                {canMove && <CloseLinkButton appointmentId={call.appointmentId} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      {view === 'table' ? (
        <AgencyTableView rows={tableRows} canMove={canMove} />
      ) : (
        <PipelineDnd canMove={canMove}>
          <div className='relative -mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-2 md:gap-4 md:overflow-visible md:px-0 xl:grid-cols-[repeat(5,minmax(15rem,1fr))] xl:overflow-x-auto'>
            {PIPELINE_COLUMNS.map((column) => {
              const deals = sales.deals.filter((d) => d.column === column);
              const here = clients.filter((c) => CLIENT_COLUMN[c.stage] === column);
              return (
                <PipelineColumn
                  key={column}
                  column={column}
                  label={COLUMN_LABELS[column]}
                  count={deals.length + here.length}
                >
                  <ColumnWindow label={COLUMN_LABELS[column]}>
                    {deals.map((d) => (
                      <PipelineCard
                        key={d.dealId}
                        name={d.name}
                        detail={d.email}
                        canMove={canMove}
                        data={{
                          kind: 'deal',
                          id: d.dealId,
                          column: d.column,
                          createHref: createHref(d)
                        }}
                      >
                        {d.column === 'audit_pending' ? (
                          <form action={setDealColumnAction.bind(null, d.dealId, 'proposal')}>
                            <Button type='submit' variant='outline' size='sm' className={wrapLabel}>
                              Audit done, start proposal
                            </Button>
                          </form>
                        ) : (
                          <>
                            <p className='text-muted-foreground text-xs'>
                              Scope of work, proposal, contract and demo.
                            </p>
                            <Link
                              className={cn(
                                buttonVariants({ variant: 'default', size: 'sm' }),
                                wrapLabel
                              )}
                              href={createHref(d)}
                            >
                              Create the client account
                            </Link>
                            <form
                              action={setDealColumnAction.bind(null, d.dealId, 'declined')}
                              className='grid gap-2'
                            >
                              <Input
                                name='reason'
                                aria-label={`Why ${d.name} declined`}
                                placeholder='Why they declined'
                                required
                              />
                              <Button type='submit' variant='outline' size='sm'>
                                Declined
                              </Button>
                            </form>
                          </>
                        )}
                      </PipelineCard>
                    ))}
                  </ColumnWindow>
                  {here.map((c) => (
                    <PipelineCard
                      key={c.tenantId}
                      name={c.name}
                      detail={`${c.stage === 'at_risk' ? 'At risk' : COLUMN_LABELS[column]} · client account`}
                      href={
                        <h3 className='font-medium'>
                          <Link
                            href={`/admin/clients/${c.tenantId}/build`}
                            className='line-clamp-2 break-words hover:underline pointer-coarse:py-3'
                          >
                            {c.name}
                          </Link>
                        </h3>
                      }
                      canMove={canMove}
                      data={{ kind: 'client', id: c.tenantId, column }}
                    >
                      <StartViewAsForm
                        tenantId={c.tenantId}
                        tenantName={c.name}
                        reasonRequired={user.kyneticRole !== 'admin'}
                      />
                      {c.stage === 'proposal' && (
                        <>
                          <p className='text-muted-foreground text-xs'>
                            Account is ready. Nothing has been sent to the owner.
                          </p>
                          <form action={startBuildingAction.bind(null, c.tenantId)}>
                            <Button type='submit' size='sm' className={wrapLabel}>
                              Signed and paid: start building
                            </Button>
                          </form>
                        </>
                      )}
                      {c.stage === 'building' && (
                        <form action={sendInviteAction.bind(null, c.tenantId)}>
                          <Button type='submit' variant='outline' size='sm' className={wrapLabel}>
                            Send the owner invite
                          </Button>
                        </form>
                      )}
                    </PipelineCard>
                  ))}
                  {deals.length + here.length === 0 && (
                    <p className='text-muted-foreground rounded-lg border border-dashed p-3 text-center'>
                      Nobody here.
                    </p>
                  )}
                </PipelineColumn>
              );
            })}
          </div>
        </PipelineDnd>
      )}
    </div>
  );
}
