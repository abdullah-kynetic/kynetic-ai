import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { AppointmentsCalendar, PanelCard } from '@/components/appointments/calendar';
import {
  APPOINTMENT_KINDS,
  appointmentKind,
  parseHiddenKinds,
  type AppointmentKind
} from '@/components/appointments/appointment-types';
import { BookingForm } from '@/components/appointments/booking-form';
import { CalendarShell } from '@/components/appointments/calendar-shell';
import { KindFilter, MiniMonth } from '@/components/appointments/side-panel';
import { parseCalendarView, visibleRange, zonedMidnight } from '@/components/appointments/model';
import { moduleSatisfied } from '@/server/modules/keys';
import { loadShellContext } from '@/server/shell';
import { listAppointments, listResources } from '@/server/appointments';
import { busyBlocksForResource } from '@/server/external-calendar/busy';
import { withTenant } from '@/server/tenancy';
import { getBusinessSettings } from '@/server/settings/business';
import { calendarDateInTimeZone } from '@/server/metrics';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import {
  cancelAppointmentAction,
  moveAppointmentAction,
  setAppointmentStatusAction
} from './actions';
import { NoAccess } from '@/components/ui/states';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

export const metadata = {
  title: 'Appointments',
  robots: { index: false, follow: false }
};

export default async function AppointmentsPage({
  searchParams
}: {
  searchParams: Promise<{
    date?: string;
    view?: string;
    hide?: string;
    open?: string;
    panel?: string;
  }>;
}) {
  const [sp, cookieStore, requestHeaders] = await Promise.all([searchParams, cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) notFound();
  const enabled = {
    keys: new Set(shell.modules.keys),
    crmLevel: shell.modules.crmLevel
  };
  if (!moduleSatisfied(enabled, { module: 'crm', level: 'lite' })) {
    return (
      <PageContainer pageTitle='Appointments'>
        <NoAccess
          title='Appointments are not part of your plan'
          description='Ask your Kynetic contact about adding the CRM.'
        />
      </PageContainer>
    );
  }
  const ctx = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role
  };
  const business = await getBusinessSettings(ctx);
  // The page is a server component; the request-time clock is the default date.
  // eslint-disable-next-line react/purity
  const today = calendarDateInTimeZone(new Date(), business.timezone);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(sp.date ?? '') ? sp.date! : today;
  const view = parseCalendarView(sp.view);
  const range = visibleRange(view, date);
  const from = zonedMidnight(range.start, business.timezone);
  const to = zonedMidnight(range.end, business.timezone);
  const [rows, busy] = await Promise.all([
    listAppointments(ctx, from, to),
    // Busy time copied from connected calendars, per active resource. Empty until one is connected.
    withTenant(ctx, async (tx) => {
      const active = (await listResources(tx)).filter((resource) => resource.active);
      const blocks: { startsAt: string; endsAt: string }[] = [];
      for (const resource of active)
        for (const block of await busyBlocksForResource(tx, resource.id, { from, to }))
          blocks.push({
            startsAt: block.blocksFrom.toISOString(),
            endsAt: block.blocksUntil.toISOString()
          });
      return blocks;
    })
  ]);
  const items = rows.map(({ appointment, contactName }) => ({
    id: appointment.id,
    startsAt: appointment.startsAt,
    endsAt: appointment.endsAt,
    status: appointment.status,
    updatedAt: appointment.updatedAt,
    notes: appointment.notes,
    contactId: appointment.contactId,
    contactName,
    kind: appointmentKind(appointment)
  }));
  const hidden = parseHiddenKinds(sp.hide);
  const counts = Object.fromEntries(
    APPOINTMENT_KINDS.map((kind) => [kind, items.filter((item) => item.kind === kind).length])
  ) as Record<AppointmentKind, number>;
  const canEdit = !shell.viewAs?.readOnly;
  return (
    <PageContainer
      pageTitle='Appointments'
      pageDescription='Month, week, and day views of your booked estimates'
    >
      <CalendarShell
        canBook={canEdit}
        initialPanel={sp.panel === 'open'}
        panel={
          <>
            <MiniMonth view={view} date={date} today={today} hidden={hidden} />
            <KindFilter
              view={view}
              date={date}
              hidden={hidden}
              counts={counts}
              hasBusy={busy.length > 0}
            />
            {canEdit ? (
              <PanelCard title='Book an appointment'>
                <BookingForm timeZone={business.timezone} />
              </PanelCard>
            ) : null}
          </>
        }
      >
        <AppointmentsCalendar
          view={view}
          date={date}
          today={today}
          timeZone={business.timezone}
          hours={business.businessHours}
          items={items}
          hidden={hidden}
          busy={busy}
          initialOpenId={sp.open}
          canEdit={canEdit}
          cancelAction={cancelAppointmentAction}
          moveAction={moveAppointmentAction}
          statusAction={setAppointmentStatusAction}
        />
      </CalendarShell>
    </PageContainer>
  );
}
