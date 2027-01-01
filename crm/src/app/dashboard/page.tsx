import { isModuleEnabled, requireModule } from '@/server/modules';
import { StatTiles } from '@/components/layout/stat-tiles';
import { CountChart } from './count-chart';
import { clientActivityLabel } from './client-view';
import { DailyTrend } from './metrics-charts';
import { TodayCard } from './today-cards';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { SetupProgressCard } from '@/components/onboarding/setup-progress-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { loadClientBuildState, loadSetupProgress } from '@/server/admin';
import { loadShellContext } from '@/server/shell';
import { listAppointments } from '@/server/appointments';
import { ForbiddenError } from '@/server/auth';
import { AppError } from '@/server/errors';
import { moduleSatisfied } from '@/server/modules/keys';
import { reviewSummary } from '@/server/reviews';
import { listMyTasks } from '@/server/tasks';
import { localToInstant } from '@/server/tasks/time';
import { addCalendarDays } from '@/server/metrics/formulas';
import { getBusinessSettings } from '@/server/settings/business';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  DASHBOARD_RANGE_NOTICE,
  calendarDateInTimeZone,
  getDashboardMetrics,
  getGuaranteeSettings,
  guaranteeProgress,
  presetRange,
  resolveDashboardRange
} from '@/server/metrics';

export const dynamic = 'force-dynamic';

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });

function rangeHref(from: string, to: string) {
  return `/dashboard?from=${from}&to=${to}`;
}

/** Null when the module is off or the role may not read it: the card is then left out. */
async function optional<T>(on: boolean, read: () => Promise<T>): Promise<T | null> {
  if (!on) return null;
  try {
    return await read();
  } catch (error) {
    if (error instanceof ForbiddenError) return null;
    if (error instanceof AppError && ['MODULE_DISABLED', 'FORBIDDEN'].includes(error.code))
      return null;
    if (error instanceof Error && error.name === 'ModuleDisabledError') return null;
    throw error;
  }
}

export default async function DashboardPage({
  searchParams
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const [cookieStore, requestHeaders, query] = await Promise.all([
    cookies(),
    headers(),
    searchParams
  ]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  // F-100: only the owner sees setup progress, and only until go-live.
  const progress =
    shell?.role === 'owner' && shell.tenant
      ? await loadSetupProgress({
          tenantId: shell.tenant.id,
          userId: shell.user.id,
          role: 'owner'
        })
      : null;
  const ctx = shell?.tenant
    ? { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role }
    : null;
  if (ctx) await requireModule(ctx, 'platform');
  // Repair shops land on their own Today page. Every other client keeps this dashboard unchanged.
  if (ctx && (await loadClientBuildState(ctx))) redirect('/dashboard/build');
  if (ctx && (await isModuleEnabled(ctx, 'shop_ops'))) redirect('/dashboard/shop/today');
  const timeZone = ctx ? (await getBusinessSettings(ctx)).timezone : 'UTC';
  // Dashboard defaults are intentionally request-time values in this server component.
  // eslint-disable-next-line react/purity
  const now = new Date();
  const range = resolveDashboardRange(query, now, timeZone);
  const presets = {
    7: presetRange(7, now, timeZone),
    30: presetRange(30, now, timeZone),
    90: presetRange(90, now, timeZone)
  };
  // The same rule the sidebar uses, so a card and its nav entry go away together.
  const modules = shell
    ? { keys: new Set(shell.modules.keys), crmLevel: shell.modules.crmLevel }
    : { keys: new Set<never>(), crmLevel: null };
  const callsOn = moduleSatisfied(modules, { module: 'alex_core' });
  const today = calendarDateInTimeZone(now, timeZone);
  const dayStart = localToInstant(`${today}T00:00`, timeZone)!;
  const dayEnd = localToInstant(`${addCalendarDays(today, 1)}T00:00`, timeZone)!;
  const [metrics, guarantee, appointments, tasks, reviews] = ctx
    ? await Promise.all([
        getDashboardMetrics(ctx, range.from, range.to),
        getGuaranteeSettings(ctx),
        listAppointments(ctx, dayStart, dayEnd),
        optional(moduleSatisfied(modules, { module: 'crm', level: 'lite' }), () =>
          listMyTasks(ctx, { scope: 'mine' }, { now })
        ),
        optional(moduleSatisfied(modules, { module: 'opm' }), () =>
          reviewSummary(ctx, { range: '12m', now })
        )
      ])
    : [null, null, null, null, null];
  const due = tasks ? [...tasks.overdue, ...tasks.today] : [];
  const clock = new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone });
  const dayAndTime = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone
  });
  const guaranteeCard = guarantee
    ? guaranteeProgress({
        baseline: guarantee.baselineOverride ?? guarantee.measuredBaseline,
        startDate: guarantee.startDate,
        booked: guarantee.bookedInWindow ?? 0,
        today: now
      })
    : null;
  const speed =
    metrics?.totals.speedToLeadMinutes == null
      ? 'No calls yet'
      : `${metrics.totals.speedToLeadMinutes} min`;
  const booking =
    metrics?.totals.bookingRate == null ? 'No leads yet' : `${metrics.totals.bookingRate}%`;
  const callsHref = `/dashboard/bookings/calls?from=${range.from}&to=${range.to}`;
  const activity = (metrics?.activity ?? []).flatMap((item) => {
    const label = clientActivityLabel(item);
    return label ? [{ ...item, label }] : [];
  });

  return (
    <PageContainer
      pageTitle='Dashboard'
      pageDescription={`Results from ${shortDate(range.from)} to ${shortDate(range.to)}`}
    >
      {progress && <SetupProgressCard progress={progress} />}
      {appointments && (
        <div className='grid min-w-0 gap-4 lg:grid-cols-2 [&>:only-child]:lg:col-span-2'>
          <TodayCard
            title="Today's appointments"
            count={appointments.length}
            rows={appointments.map(({ appointment, contactName }) => ({
              id: appointment.id,
              title: contactName ?? 'Appointment',
              when: clock.format(new Date(appointment.startsAt))
            }))}
            empty='Nothing on the calendar today.'
            href='/dashboard/bookings/appointments'
            action='Open calendar'
          />
          {tasks && (
            <TodayCard
              title='Tasks due'
              count={due.length}
              rows={due.map((task) => ({
                id: task.id,
                title: task.title,
                when:
                  tasks.overdue.includes(task) && task.dueAt
                    ? `Overdue, ${dayAndTime.format(new Date(task.dueAt))}`
                    : clock.format(new Date(task.dueAt!))
              }))}
              empty='Nothing due today.'
              href='/dashboard/leads/tasks'
              action='Open tasks'
            />
          )}
        </div>
      )}
      <form method='get' className='flex flex-wrap items-end gap-3' aria-label='Date range'>
        {(
          [
            ['7 days', presets[7]],
            ['30 days', presets[30]],
            ['90 days', presets[90]]
          ] as const
        ).map(([label, preset]) => (
          <a
            key={label}
            className='bg-card hover:bg-secondary inline-flex min-h-11 items-center rounded-[var(--radius-control)] border px-3 text-sm transition-colors'
            href={rangeHref(preset.from, preset.to)}
          >
            {label}
          </a>
        ))}
        <div className='grid gap-1'>
          <label htmlFor='dashboard-from' className='text-sm'>
            From
          </label>
          <Input id='dashboard-from' name='from' type='date' defaultValue={range.from} required />
        </div>
        <div className='grid gap-1'>
          <label htmlFor='dashboard-to' className='text-sm'>
            To
          </label>
          <Input id='dashboard-to' name='to' type='date' defaultValue={range.to} required />
        </div>
        <Button type='submit' variant='outline'>
          Apply
        </Button>
      </form>
      {range.notice ? (
        <p role='status' className='rounded border p-3 text-sm'>
          {range.notice === DASHBOARD_RANGE_NOTICE ? range.notice : DASHBOARD_RANGE_NOTICE}
        </p>
      ) : null}
      {metrics && (
        <div className='grid min-w-0 gap-4'>
          <section aria-labelledby='dashboard-came-in' className='grid min-w-0 gap-2'>
            <h2 id='dashboard-came-in' className='text-base font-medium'>
              What came in
            </h2>
            <StatTiles
              label='Dashboard in numbers'
              tiles={[
                {
                  label: 'Leads',
                  value: metrics.totals.leads,
                  key: true,
                  href: `/dashboard/leads/contacts?createdAt=${range.from},${range.to}`
                },
                {
                  label: 'Booked',
                  value: metrics.totals.estimatesBooked,
                  href: '/dashboard/bookings/appointments'
                },
                { label: 'Booking rate', value: booking, href: '/dashboard/bookings' },
                {
                  label: 'Revenue',
                  value: `$${(metrics.totals.revenueCents / 100).toLocaleString('en-US')}`,
                  href: '/dashboard/leads/pipeline'
                }
              ]}
            />
          </section>
          {callsOn && (
            <section aria-labelledby='dashboard-calls' className='grid min-w-0 gap-2'>
              <h2 id='dashboard-calls' className='text-base font-medium'>
                Alex calls
              </h2>
              <StatTiles
                label='Calls in numbers'
                tiles={[
                  { label: 'Calls', value: metrics.totals.calls, href: callsHref },
                  { label: 'Reached', value: metrics.totals.contactsReached, href: callsHref },
                  { label: 'Speed to lead', value: speed, href: callsHref }
                ]}
              />
            </section>
          )}
          {reviews && (
            <section aria-labelledby='dashboard-reviews' className='grid min-w-0 gap-2'>
              <h2 id='dashboard-reviews' className='text-base font-medium'>
                Reviews
              </h2>
              <StatTiles
                label='Reviews in numbers'
                tiles={[
                  {
                    label: 'Rating',
                    value: reviews.rating == null ? 'No rating yet' : reviews.rating.toFixed(1),
                    href: '/dashboard/reputation/reviews'
                  },
                  {
                    label: 'Total reviews',
                    value: reviews.totalReviews.toLocaleString('en-US'),
                    href: '/dashboard/reputation/reviews'
                  },
                  {
                    label: 'New this month',
                    value: reviews.newThisMonth.toLocaleString('en-US'),
                    href: '/dashboard/reputation/reviews'
                  }
                ]}
              />
            </section>
          )}
        </div>
      )}
      {metrics && (
        <div className='grid min-w-0 gap-4 lg:grid-cols-3'>
          <div className='min-w-0 lg:col-span-2 [&>section]:h-full'>
            <DailyTrend days={metrics.days} />
          </div>
          <CountChart
            name='Conversion funnel'
            highlight='last'
            empty='No funnel activity in this range.'
            rows={[
              { label: 'Leads', value: metrics.totals.leads },
              ...(callsOn ? [{ label: 'Reached', value: metrics.totals.contactsReached }] : []),
              { label: 'Booked', value: metrics.totals.estimatesBooked },
              { label: 'Won', value: metrics.totals.wonDeals }
            ]}
          />
          <CountChart
            name='Lead sources'
            ranked
            empty='No leads in this range.'
            rows={metrics.sources.map((source) => ({
              label: source.source,
              value: source.leads
            }))}
          />
          <div className='bg-card rounded-[var(--radius-card)] border p-4 sm:p-5 lg:col-span-2'>
            <h2 className='text-base font-medium'>Recent activity</h2>
            {activity.length ? (
              <ul className='mt-3 divide-y'>
                {activity.map((item) => (
                  <li key={item.id} className='py-2'>
                    <p className='text-sm break-words'>{item.summary}</p>
                    <p className='text-muted-foreground text-xs'>
                      {item.label} · {dayAndTime.format(new Date(item.occurredAt))}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className='text-muted-foreground mt-3 text-sm'>No recent activity.</p>
            )}
          </div>
        </div>
      )}
      <div className='rounded-[var(--radius-card)] bg-card p-4 sm:p-5 border'>
        <p className='font-medium'>Booking guarantee</p>
        <p className='text-muted-foreground mt-1 text-sm'>
          20% more booked appointments than last month, measured over 30 days.
        </p>
        {guaranteeCard ? (
          <>
            <p className='mt-2 text-sm'>
              Last month: {guaranteeCard.baseline}. Target: {guaranteeCard.target}. Booked in this
              window: {guaranteeCard.booked}. {guaranteeCard.daysLeft} days left.
            </p>
            <div className='bg-muted mt-3 h-2 rounded'>
              <div
                className='bg-primary h-2 rounded'
                style={{ width: `${guaranteeCard.percent}%` }}
              />
            </div>
          </>
        ) : (
          <p className='text-muted-foreground mt-2 text-sm'>
            Not set yet. Kynetic enters last month&apos;s booked appointments before this starts.
          </p>
        )}
      </div>
    </PageContainer>
  );
}
