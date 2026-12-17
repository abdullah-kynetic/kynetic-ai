import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { BookingSettings } from '@/components/booking/booking-settings';
import {
  getBookingSettings,
  listExceptions,
  listResources,
  listServices
} from '@/server/appointments';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { moduleSatisfied } from '@/server/modules/keys';
import { loadShellContext } from '@/server/shell';
import { withTenant } from '@/server/tenancy';
import { SettingsPage } from '../settings-page';
import {
  createExceptionAction,
  createResourceAction,
  createServiceAction,
  deleteExceptionAction,
  saveReminderSettingsAction,
  saveRulesAction,
  updateResourceAction,
  updateServiceAction
} from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Booking settings', robots: { index: false, follow: false } };

// SPEC-2-01 section 10. Reads run in the tenant's own transaction; writes go through owner-only actions.
export default async function BookingSettingsPage() {
  const [h, ck] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    ck.get('tenant_id')?.value,
    undefined,
    ck.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) notFound();
  const enabled = { keys: new Set(shell.modules.keys), crmLevel: shell.modules.crmLevel };
  if (!moduleSatisfied(enabled, { module: 'crm', level: 'lite' })) {
    return (
      <SettingsPage
        pageTitle='Booking settings'
        access={false}
        accessFallback='Booking is not turned on for this account. Ask your Kynetic contact to add it.'
      >
        {null}
      </SettingsPage>
    );
  }
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  const data = await withTenant(ctx, async (tx) => ({
    services: await listServices(tx),
    resources: await listResources(tx),
    exceptions: await listExceptions(tx, {}),
    reminders: await getBookingSettings(tx)
  }));
  return (
    <SettingsPage
      pageTitle='Booking settings'
      pageDescription='What customers can book, who does it, when you are open and when reminders go out'
    >
      <BookingSettings
        canEdit={shell.role === 'owner' && !shell.viewAs?.readOnly}
        services={data.services.map((s) => ({
          id: s.id,
          slug: s.slug,
          name: s.name,
          durationMinutes: s.durationMinutes,
          bufferBeforeMinutes: s.bufferBeforeMinutes,
          bufferAfterMinutes: s.bufferAfterMinutes,
          slotStepMinutes: s.slotStepMinutes,
          minNoticeMinutes: s.minNoticeMinutes,
          maxHorizonDays: s.maxHorizonDays,
          public: s.public,
          active: s.active,
          resourceIds: s.resourceIds
        }))}
        resources={data.resources.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          active: r.active,
          rules: r.rules.map((x) => ({
            weekday: x.weekday,
            startTime: x.startTime,
            endTime: x.endTime
          }))
        }))}
        exceptions={data.exceptions.map((x) => ({
          id: x.id,
          resourceId: x.resourceId,
          onDate: x.onDate,
          kind: x.kind as 'closed' | 'custom',
          startTime: x.startTime,
          endTime: x.endTime,
          reason: x.reason
        }))}
        reminders={{
          confirmationEnabled: data.reminders.confirmationEnabled,
          offsetsMinutes: data.reminders.offsetsMinutes
        }}
        actions={{
          createService: createServiceAction,
          updateService: updateServiceAction,
          createResource: createResourceAction,
          updateResource: updateResourceAction,
          saveRules: saveRulesAction,
          createException: createExceptionAction,
          deleteException: deleteExceptionAction,
          saveReminders: saveReminderSettingsAction
        }}
      />
    </SettingsPage>
  );
}
