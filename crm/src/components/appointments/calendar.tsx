// Adapted from next-shadcn-admin-dashboard-baseui (MIT, Copyright (c) 2024 Mohammed Arham Khan). See crm/THIRD_PARTY_NOTICES.md.
// The look of Studio Admin's calendar (header, view switch, chips) on the portal's own calendar. The
// engine is not used: FullCalendar is not a dependency (decision D2).
import { IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import type { BusinessHours } from '@/server/settings/hours';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { AppointmentKind } from './appointment-types';
import { KIND_CHIP, KIND_LABEL } from './appointment-types';
import {
  AppointmentCard,
  CalendarInteractions,
  type CalendarActions,
  type InteractiveItem
} from './calendar-interactive';
import { calendarHref } from './href';
import {
  CALENDAR_END_HOUR,
  CALENDAR_START_HOUR,
  addCalendarDays,
  busyParts,
  hourIsOpen,
  mondayIndex,
  shiftAnchor,
  startOfWeek,
  visibleRange,
  zonedDateTime,
  type BusyBlock,
  type BusyPart,
  type CalendarView
} from './model';

export type CalendarItem = InteractiveItem;

type PlacedItem = { item: CalendarItem; when: { date: string; minutes: number; label: string } };

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Chips a month cell shows before "+N more". */
const MONTH_CHIPS = 3;

const utc = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(
    new Date(`${date}T12:00:00Z`)
  );

function periodTitle(view: CalendarView, date: string) {
  if (view === 'month') return utc(date, { month: 'long', year: 'numeric' });
  if (view === 'day')
    return utc(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const { start, end } = visibleRange(view, date);
  const last = addCalendarDays(end, -1);
  return `${utc(start, { month: 'short', day: 'numeric' })} to ${utc(last, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

const daysFrom = (start: string, end: string) => {
  const days: string[] = [];
  for (let day = start; day < end; day = addCalendarDays(day, 1)) days.push(day);
  return days;
};

function hourLabel(hour: number) {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const clock = hour % 12 === 0 ? 12 : hour % 12;
  return `${clock} ${suffix}`;
}

const control = cn(
  buttonVariants({ variant: 'outline' }),
  'min-w-11 rounded-none first:rounded-s-md last:rounded-e-md -ms-px first:ms-0'
);

function BusyChip({ label }: { label: string }) {
  return (
    <p className='border-input bg-muted text-muted-foreground rounded-md border border-dashed p-1.5 text-xs'>
      Busy {label}
    </p>
  );
}

export function AppointmentsCalendar({
  view,
  date,
  today,
  timeZone,
  hours,
  items,
  hidden,
  busy,
  canEdit,
  initialOpenId,
  ...actions
}: CalendarActions & {
  view: CalendarView;
  date: string;
  today: string;
  timeZone: string;
  hours: BusinessHours;
  items: CalendarItem[];
  /** Types switched off in the side panel. */
  hidden: AppointmentKind[];
  /** Busy time copied from connected calendars. Shown, never editable. */
  busy: BusyBlock[];
  /** False for a read-only view (staff view-as): no drag, no move, no status buttons. */
  canEdit: boolean;
  initialOpenId?: string;
}) {
  const range = visibleRange(view, date);
  const hoursConfigured = (['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).some(
    (day) => (hours[day] ?? []).length > 0
  );
  const shown = items.filter((item) => !hidden.includes(item.kind));
  const placed = shown.map((item) => ({ item, when: zonedDateTime(item.startsAt, timeZone) }));
  const inPeriod =
    view === 'month' ? placed.filter((row) => row.when.date.startsWith(date.slice(0, 7))) : placed;
  const periodDays =
    view === 'month'
      ? Number(
          utc(addCalendarDays(`${shiftAnchor('month', date, 1).slice(0, 7)}-01`, -1), {
            day: 'numeric'
          })
        )
      : daysFrom(range.start, range.end).length;
  const busyShown = busyParts(busy, daysFrom(range.start, range.end), timeZone);
  const views = ['agenda', 'day', 'week', 'month'] as const;

  return (
    <CalendarInteractions
      timeZone={timeZone}
      canEdit={canEdit}
      items={items}
      initialOpenId={initialOpenId}
      {...actions}
    >
      <div className='bg-card min-w-0 overflow-hidden rounded-[var(--radius-card)] border'>
        <div className='bg-surface-sunken flex flex-wrap items-center justify-between gap-3 border-b p-3'>
          <div className='min-w-0'>
            <p className='text-lg leading-tight font-medium'>{periodTitle(view, date)}</p>
            <p className='text-muted-foreground text-sm'>
              {periodDays} {periodDays === 1 ? 'day' : 'days'}, {inPeriod.length}{' '}
              {inPeriod.length === 1 ? 'appointment' : 'appointments'}
            </p>
          </div>
          <div className='flex flex-wrap items-center gap-2'>
            <div className='flex'>
              <a
                className={control}
                href={calendarHref(view, shiftAnchor(view, date, -1), hidden)}
                aria-label='Previous'
              >
                <IconChevronLeft className='size-4' aria-hidden='true' />
              </a>
              <a className={control} href={calendarHref(view, today, hidden)}>
                Today
              </a>
              <a
                className={control}
                href={calendarHref(view, shiftAnchor(view, date, 1), hidden)}
                aria-label='Next'
              >
                <IconChevronRight className='size-4' aria-hidden='true' />
              </a>
            </div>
            <div className='bg-muted flex gap-1 rounded-lg p-1'>
              {views.map((name) => (
                <a
                  key={name}
                  aria-current={name === view ? 'page' : undefined}
                  className={cn(
                    'focus-visible:ring-ring min-h-11 min-w-11 items-center justify-center rounded-md px-3 text-sm capitalize focus-visible:ring-2 focus-visible:outline-none',
                    name === view ? 'bg-card border font-medium' : 'hover:bg-card',
                    name === 'week' || name === 'month' ? 'hidden md:inline-flex' : 'inline-flex'
                  )}
                  href={calendarHref(name, date, hidden)}
                >
                  {name}
                </a>
              ))}
            </div>
          </div>
        </div>
        <p className='text-muted-foreground border-b px-3 py-2 text-xs'>
          Times are {timeZone}.{' '}
          {hoursConfigured
            ? 'Shaded hours are outside business hours.'
            : 'Business hours are not set yet, so nothing is shaded.'}
        </p>
        {view === 'week' || view === 'month' ? (
          // SPEC-2-04 phone width: agenda and day only.
          <div className='grid gap-2 p-3 text-sm md:hidden'>
            <p>
              {view === 'week' ? 'Week' : 'Month'} view needs a wider screen. Open the day view or
              the agenda.
            </p>
            <div className='flex flex-wrap gap-2'>
              <a
                className={buttonVariants({ variant: 'outline' })}
                href={calendarHref('day', date, hidden)}
              >
                Open day view
              </a>
              <a
                className={buttonVariants({ variant: 'outline' })}
                href={calendarHref('agenda', date, hidden)}
              >
                Open agenda
              </a>
            </div>
          </div>
        ) : null}
        {view === 'month' ? (
          <div className='hidden md:block'>
            <MonthGrid date={date} today={today} hidden={hidden} placed={placed} busy={busyShown} />
          </div>
        ) : view === 'agenda' ? (
          <AgendaList placed={placed} busy={busyShown} />
        ) : (
          <div className={view === 'week' ? 'hidden md:block' : undefined}>
            <HourGrid
              view={view}
              date={date}
              today={today}
              rangeStart={range.start}
              hours={hours}
              hidden={hidden}
              placed={placed}
              busy={busyShown}
            />
          </div>
        )}
        {shown.length === 0 ? (
          <div className='text-muted-foreground border-t p-3 text-sm'>
            <p>No appointments in this window.</p>
            <p>
              {items.length > 0
                ? 'Turn a type back on under Booked by to see them.'
                : 'Booked estimates show up here.'}
            </p>
          </div>
        ) : null}
      </div>
    </CalendarInteractions>
  );
}

function AgendaList({ placed, busy }: { placed: PlacedItem[]; busy: BusyPart[] }) {
  const sorted = placed.toSorted((a, b) => a.item.startsAt.localeCompare(b.item.startsAt));
  const days = [
    ...new Set([...sorted.map((row) => row.when.date), ...busy.map((part) => part.day)])
  ].toSorted();
  return (
    <div className='divide-y'>
      {days.map((day) => (
        <section key={day} aria-labelledby={`agenda-${day}`}>
          <h3 id={`agenda-${day}`} className='bg-muted px-3 py-2 text-sm font-medium'>
            {utc(day, { weekday: 'long', month: 'long', day: 'numeric' })}
          </h3>
          <ul className='grid gap-2 p-3'>
            {sorted
              .filter((row) => row.when.date === day)
              .map(({ item, when }) => (
                <li key={item.id} data-status={item.status}>
                  <AppointmentCard item={item} label={when.label} />
                  {item.notes ? (
                    <p className='text-muted-foreground mt-1 text-sm break-words'>{item.notes}</p>
                  ) : null}
                </li>
              ))}
            {busy
              .filter((part) => part.day === day)
              .map((part) => (
                <li key={`busy-${part.label}`}>
                  <BusyChip label={part.label} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const dayNumber = (isToday: boolean) =>
  cn(
    'inline-flex size-7 items-center justify-center rounded-full tabular-nums',
    isToday && 'bg-primary text-primary-foreground font-semibold'
  );

function MonthGrid({
  date,
  today,
  hidden,
  placed,
  busy
}: {
  date: string;
  today: string;
  hidden: AppointmentKind[];
  placed: PlacedItem[];
  busy: BusyPart[];
}) {
  const start = startOfWeek(`${date.slice(0, 7)}-01`);
  const days = daysFrom(start, visibleRange('month', date).end);
  return (
    <div>
      <div className='text-muted-foreground grid grid-cols-7 border-b text-center text-xs font-medium'>
        {WEEKDAY_LABELS.map((label) => (
          <div key={label} className='py-2'>
            {label}
          </div>
        ))}
      </div>
      <div className='bg-border grid grid-cols-7 gap-px'>
        {days.map((day) => {
          const inMonth = day.slice(0, 7) === date.slice(0, 7);
          const matches = placed
            .filter((row) => row.when.date === day)
            .toSorted((a, b) => a.when.minutes - b.when.minutes);
          return (
            <div
              key={day}
              className={cn('min-h-28 min-w-0 p-1', inMonth ? 'bg-card' : 'bg-surface-sunken')}
            >
              <a
                className='focus-visible:ring-ring inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-sm focus-visible:ring-2 focus-visible:outline-none'
                href={calendarHref('day', day, hidden)}
              >
                <span className='sr-only'>Open {utc(day, { month: 'long' })} </span>
                <span className={dayNumber(day === today)}>{Number(day.slice(8))}</span>
              </a>
              <ul className='grid gap-1'>
                {matches.slice(0, MONTH_CHIPS).map(({ item, when }) => (
                  <li key={item.id} className='min-w-0'>
                    {/* A link, not a button: it opens that day with this appointment's sheet. */}
                    <a
                      href={calendarHref('day', day, hidden, { open: item.id })}
                      data-kind={item.kind}
                      className={cn(
                        'focus-visible:ring-ring block min-h-11 rounded-md border border-l-4 px-1 py-0.5 text-xs focus-visible:ring-2 focus-visible:outline-none',
                        KIND_CHIP[item.kind]
                      )}
                    >
                      <span className='block truncate font-semibold tabular-nums'>
                        {when.label}
                      </span>
                      <span className='block truncate'>{item.contactName ?? 'Appointment'}</span>
                      <span className='sr-only'>{KIND_LABEL[item.kind]}</span>
                    </a>
                  </li>
                ))}
                {matches.length > MONTH_CHIPS ? (
                  <li>
                    <a
                      className='text-primary-text inline-flex min-h-11 items-center text-xs underline underline-offset-4'
                      href={calendarHref('day', day, hidden)}
                    >
                      +{matches.length - MONTH_CHIPS} more
                    </a>
                  </li>
                ) : null}
                {busy
                  .filter((part) => part.day === day)
                  .slice(0, 1)
                  .map((part) => (
                    <li key='busy'>
                      <BusyChip label={part.label} />
                    </li>
                  ))}
              </ul>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HourGrid({
  view,
  date,
  today,
  rangeStart,
  hours,
  hidden,
  placed,
  busy
}: {
  view: 'day' | 'week';
  date: string;
  today: string;
  rangeStart: string;
  hours: BusinessHours;
  hidden: AppointmentKind[];
  placed: PlacedItem[];
  busy: BusyPart[];
}) {
  const days =
    view === 'day'
      ? [date]
      : Array.from({ length: 7 }, (_, index) => addCalendarDays(rangeStart, index));
  const hoursOfDay = Array.from(
    { length: CALENDAR_END_HOUR - CALENDAR_START_HOUR },
    (_, index) => CALENDAR_START_HOUR + index
  );
  const outside = placed.filter((row) => {
    const hour = Math.floor(row.when.minutes / 60);
    return !days.includes(row.when.date) || hour < CALENDAR_START_HOUR || hour >= CALENDAR_END_HOUR;
  });
  const headerCell = 'border-b p-1 text-center font-medium';
  return (
    <div className='overflow-x-auto'>
      <table
        className={cn('w-full table-fixed border-collapse text-sm', view === 'week' && 'min-w-xl')}
      >
        <caption className='sr-only'>
          {view === 'day' ? `Day of ${date}` : `Week of ${rangeStart}`}
        </caption>
        <thead>
          <tr>
            <th scope='col' className={cn(headerCell, 'w-16 text-xs')}>
              Time
            </th>
            {days.map((day) => (
              <th key={day} scope='col' className={headerCell}>
                <a
                  className='hover:bg-muted focus-visible:ring-ring inline-flex min-h-11 min-w-11 flex-wrap items-center justify-center gap-x-1 rounded-md text-xs focus-visible:ring-2 focus-visible:outline-none'
                  href={calendarHref('day', day, hidden)}
                >
                  <span className='text-muted-foreground'>{WEEKDAY_LABELS[mondayIndex(day)]}</span>{' '}
                  <span className={dayNumber(day === today)}>{day.slice(-2)}</span>
                </a>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hoursOfDay.map((hour) => (
            <tr key={hour} className='h-14'>
              <th
                scope='row'
                className='text-muted-foreground border-b p-1 text-right align-top text-xs font-normal whitespace-nowrap'
              >
                {hourLabel(hour)}
              </th>
              {days.map((day) => {
                const open = hourIsOpen(hours, day, hour);
                const matches = placed.filter(
                  (row) => row.when.date === day && Math.floor(row.when.minutes / 60) === hour
                );
                const blocked = busy.filter((part) => part.day === day && part.hour === hour);
                return (
                  <td
                    key={day}
                    className={cn(
                      'data-[drop-state=conflict]:bg-destructive/20! data-[drop-state=ok]:bg-primary/10! border-b border-l p-0.5 align-top',
                      open === false && 'bg-muted'
                    )}
                    data-outside-hours={open === false ? 'true' : undefined}
                    data-cell={`${day}T${String(hour).padStart(2, '0')}`}
                  >
                    {matches.length + blocked.length > 0 ? (
                      <ul className='grid gap-0.5'>
                        {matches.map(({ item, when }) => (
                          <li key={item.id} className='min-w-0'>
                            <AppointmentCard item={item} label={when.label} />
                          </li>
                        ))}
                        {blocked.map((part) => (
                          <li key={`busy-${part.label}`}>
                            <BusyChip label={part.label} />
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {outside.length > 0 ? (
        <section aria-labelledby='outside-hours' className='grid gap-2 p-3'>
          <h3 id='outside-hours' className='text-sm font-medium'>
            Also in this view
          </h3>
          <ul className='grid gap-2'>
            {outside.map(({ item, when }) => (
              <li key={item.id}>
                <AppointmentCard item={item} label={`${when.date} ${when.label}`} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function PanelCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className='bg-card grid gap-3 rounded-[var(--radius-card)] border p-4'>
      <h3 className='text-sm font-medium'>{title}</h3>
      {children}
    </section>
  );
}
