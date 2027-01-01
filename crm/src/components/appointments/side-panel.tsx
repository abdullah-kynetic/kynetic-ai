import { IconCheck, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';
import {
  APPOINTMENT_KINDS,
  KIND_LABEL,
  KIND_SWATCH,
  type AppointmentKind
} from './appointment-types';
import { calendarHref } from './href';
import {
  addCalendarDays,
  addCalendarMonths,
  startOfWeek,
  visibleRange,
  type CalendarView
} from './model';
import { cn } from '@/lib/utils';

const monthName = (date: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(
    new Date(`${date}T12:00:00Z`)
  );
const dayName = (date: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric'
  }).format(new Date(`${date}T12:00:00Z`));

const step =
  'hover:bg-muted focus-visible:ring-ring inline-flex size-11 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:outline-none';

/** The small month at the side. A day opens that day (in the view you are in, for week and agenda). */
export function MiniMonth({
  view,
  date,
  today,
  hidden
}: {
  view: CalendarView;
  date: string;
  today: string;
  hidden: AppointmentKind[];
}) {
  const first = `${date.slice(0, 7)}-01`;
  const range = visibleRange('month', date);
  const start = startOfWeek(first);
  const days: string[] = [];
  for (let day = start; day < range.end; day = addCalendarDays(day, 1)) days.push(day);
  const target = view === 'month' ? 'day' : view;
  return (
    <nav aria-label='Pick a date' className='-mx-4 grid gap-1 sm:mx-0'>
      <div className='flex items-center justify-between'>
        <a
          className={step}
          href={calendarHref(view, addCalendarMonths(date, -1), hidden, { panel: true })}
          aria-label='Previous month'
        >
          <IconChevronLeft className='size-4' aria-hidden='true' />
        </a>
        <p className='text-sm font-medium'>{monthName(date)}</p>
        <a
          className={step}
          href={calendarHref(view, addCalendarMonths(date, 1), hidden, { panel: true })}
          aria-label='Next month'
        >
          <IconChevronRight className='size-4' aria-hidden='true' />
        </a>
      </div>
      <div
        className='text-muted-foreground grid grid-cols-7 text-center text-xs'
        aria-hidden='true'
      >
        {['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
      <div className='grid grid-cols-7'>
        {days.map((day) => (
          <a
            key={day}
            href={calendarHref(target, day, hidden)}
            aria-current={day === date ? 'date' : undefined}
            className={cn(
              'hover:bg-muted focus-visible:ring-ring inline-flex min-h-11 items-center justify-center rounded-md text-sm tabular-nums focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset',
              day.slice(0, 7) !== date.slice(0, 7) && 'text-muted-foreground',
              day === today && 'text-primary-text font-semibold underline underline-offset-4',
              day === date && 'bg-muted font-semibold'
            )}
          >
            <span className='sr-only'>{dayName(day)}, </span>
            {Number(day.slice(8))}
          </a>
        ))}
      </div>
    </nav>
  );
}

/** Which types show. Each is a link, so the choice is in the address and survives a reload. */
export function KindFilter({
  view,
  date,
  hidden,
  counts,
  hasBusy
}: {
  view: CalendarView;
  date: string;
  hidden: AppointmentKind[];
  counts: Record<AppointmentKind, number>;
  hasBusy: boolean;
}) {
  return (
    <section aria-labelledby='calendar-filters' className='grid gap-1'>
      <h3 id='calendar-filters' className='text-sm font-medium'>
        Booked by
      </h3>
      <ul>
        {APPOINTMENT_KINDS.map((kind) => {
          const on = !hidden.includes(kind);
          const next = on ? [...hidden, kind] : hidden.filter((other) => other !== kind);
          return (
            <li key={kind}>
              <a
                href={calendarHref(view, date, next, { panel: true })}
                className='hover:bg-muted focus-visible:ring-ring flex min-h-11 items-center gap-2 rounded-md px-2 text-sm focus-visible:ring-2 focus-visible:outline-none'
              >
                <span
                  aria-hidden='true'
                  className='border-input inline-flex size-4 items-center justify-center rounded border'
                >
                  {on ? <IconCheck className='size-3' /> : null}
                </span>
                <span
                  aria-hidden='true'
                  className={cn('size-2.5 rounded-full', KIND_SWATCH[kind])}
                />
                <span className='sr-only'>{on ? 'Hide ' : 'Show '}</span>
                <span className={on ? undefined : 'text-muted-foreground line-through'}>
                  {KIND_LABEL[kind]}
                </span>
                <span className='text-muted-foreground ms-auto tabular-nums'>{counts[kind]}</span>
              </a>
            </li>
          );
        })}
      </ul>
      {hasBusy ? (
        <p className='text-muted-foreground flex items-center gap-2 px-2 text-sm'>
          <span aria-hidden='true' className='border-input size-4 rounded border border-dashed' />
          Busy on a connected calendar
        </p>
      ) : null}
    </section>
  );
}
