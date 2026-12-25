import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { StatTiles } from '@/components/layout/stat-tiles';
import { StatusPill } from '@/components/ui/status-pill';
import { getEnv } from '@/server/env';
import { buildDemoView, FOUNDER_REV_SHARE_PERCENT, totalActions } from '@/server/ai-team/demo';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { title: 'Your AI team' };
export const dynamic = 'force-dynamic';

const usd = (cents: number) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  }).format(cents / 100);
const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC'
  });

export default function AiTeamPage() {
  // Off by default. Off answers 404 so the page does not exist for anyone.
  if (!getEnv().MANAGED_AI_TEAM_VIEW_ENABLED) notFound();
  const view = buildDemoView();
  const { outcomes } = view;
  return (
    <PageContainer
      pageTitle='Your AI team'
      pageDescription='Kynetic Remodel, by Kynetic AI. Who is working for you, what they did this week, and what it earned. Demo data only.'
    >
      <div className='flex flex-col gap-6'>
        <p className='text-muted-foreground text-sm'>{view.businessName}</p>
        <StatTiles
          label='Outcomes'
          tiles={[
            {
              label: 'Fast responses',
              value: `${outcomes.fastResponsePercent}%`,
              note: 'new leads answered in under a minute'
            },
            {
              label: 'Missed calls saved',
              value: outcomes.missedCallsSaved,
              note: view.periodLabel
            },
            {
              label: 'Stale quotes re-engaged',
              value: outcomes.staleQuotesReengaged,
              note: view.periodLabel
            },
            {
              label: 'Recovered revenue',
              value: usd(outcomes.recoveredRevenueCents),
              key: true,
              note: `Founder rev-share at ${FOUNDER_REV_SHARE_PERCENT}%: ${usd(view.revShareCents)}`
            }
          ]}
        />

        <section aria-labelledby='roster' className='flex flex-col gap-3'>
          <h2 id='roster' className='text-base font-medium'>
            AI employees
            <span className='text-muted-foreground ml-2 text-sm font-normal'>
              {totalActions(view.employees)} actions this week
            </span>
          </h2>
          {view.employees.length === 0 ? (
            <p className='text-muted-foreground text-sm'>No AI employees are set up yet.</p>
          ) : null}
          <ul className='grid gap-3 sm:grid-cols-2 lg:grid-cols-3'>
            {view.employees.map((e) => (
              <li
                key={e.key}
                className='bg-card flex flex-col gap-2 rounded-[var(--radius-card)] border p-4'
              >
                <div className='flex items-start justify-between gap-2'>
                  <h3 className='font-medium'>{e.name}</h3>
                  <StatusPill tone={e.status === 'working' ? 'gain' : 'neutral'}>
                    {e.status === 'working' ? 'Working' : 'Paused'}
                  </StatusPill>
                </div>
                <p className='text-muted-foreground text-sm'>{e.role}</p>
                <dl className='mt-1 flex justify-between text-sm'>
                  <div>
                    <dt className='text-muted-foreground text-xs'>Actions this week</dt>
                    <dd className='tabular-nums'>{e.actionsThisWeek}</dd>
                  </div>
                  <div className='text-right'>
                    <dt className='text-muted-foreground text-xs'>Last upgraded</dt>
                    <dd>{day(e.lastUpgraded)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby='log' className='flex flex-col gap-3'>
          <h2 id='log' className='text-base font-medium'>
            Weekly optimization log
          </h2>
          {view.log.length === 0 ? (
            <p className='text-muted-foreground text-sm'>No changes logged yet this month.</p>
          ) : null}
          <ol className='bg-card divide-y rounded-[var(--radius-card)] border'>
            {view.log.map((entry) => (
              <li key={`${entry.weekOf}-${entry.employee}`} className='flex flex-col gap-1 p-4'>
                <div className='flex flex-wrap items-baseline justify-between gap-2'>
                  <span className='font-medium'>{entry.employee}</span>
                  <span className='text-muted-foreground text-xs'>Week of {day(entry.weekOf)}</span>
                </div>
                <p className='text-sm'>{entry.change}</p>
                <p className='text-muted-foreground text-sm'>{entry.result}</p>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </PageContainer>
  );
}
