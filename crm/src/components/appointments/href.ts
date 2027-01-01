import type { AppointmentKind } from './appointment-types';
import type { CalendarView } from './model';

/**
 * Query-only links, so they stay on the current address (`/dashboard/appointments` redirects into
 * the Calls and bookings area, and a full path would pay for that redirect on every step).
 */
export function calendarHref(
  view: CalendarView,
  date: string,
  hidden: AppointmentKind[],
  extra?: { open?: string; panel?: boolean }
) {
  const query = new URLSearchParams({ view, date });
  if (hidden.length) query.set('hide', hidden.join(','));
  if (extra?.open) query.set('open', extra.open);
  if (extra?.panel) query.set('panel', 'open');
  return `?${query}`;
}
