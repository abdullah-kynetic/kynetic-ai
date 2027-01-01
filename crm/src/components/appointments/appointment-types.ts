// The appointment types shown as colored chips and side panel filters: where a booking came from.
// Read from fields every appointment already has (`source`, `booked_by`). Color is never the only
// signal: the type's name is on the chip for screen readers, in the detail sheet and in the filter.
// No name may contain "book": the chip is a button, and "Book" is the booking form's button.

export type AppointmentKind = 'team' | 'phone' | 'online' | 'auto';

export const APPOINTMENT_KINDS: AppointmentKind[] = ['team', 'phone', 'online', 'auto'];

export const KIND_LABEL: Record<AppointmentKind, string> = {
  team: 'Your team',
  phone: 'Phone assistant',
  online: 'Online',
  auto: 'Automatic'
};

/** Soft tint and a solid left edge from the theme's chart tokens; the text stays `foreground`. */
export const KIND_CHIP: Record<AppointmentKind, string> = {
  team: 'border-l-chart-1 bg-chart-1/10 hover:bg-chart-1/20',
  phone: 'border-l-chart-5 bg-chart-5/10 hover:bg-chart-5/20',
  online: 'border-l-chart-2 bg-chart-2/10 hover:bg-chart-2/20',
  auto: 'border-l-chart-4 bg-chart-4/10 hover:bg-chart-4/20'
};

export const KIND_SWATCH: Record<AppointmentKind, string> = {
  team: 'bg-chart-1',
  phone: 'bg-chart-5',
  online: 'bg-chart-2',
  auto: 'bg-chart-4'
};

export function appointmentKind(row: { source?: string; bookedBy: string }): AppointmentKind {
  if (row.bookedBy === 'alex' || row.source === 'alex') return 'phone';
  if (
    row.bookedBy === 'client_portal' ||
    row.source === 'public_page' ||
    row.source === 'agency_page'
  )
    return 'online';
  if (row.bookedBy === 'automation' || row.source === 'api' || row.source === 'calendar_sync')
    return 'auto';
  return 'team';
}

/** `?hide=phone,online` to the set of hidden types. Unknown values are ignored. */
export function parseHiddenKinds(value: string | undefined): AppointmentKind[] {
  const asked = new Set((value ?? '').split(','));
  return APPOINTMENT_KINDS.filter((kind) => asked.has(kind));
}
