import { and, asc, eq, isNull } from 'drizzle-orm';
import { recordActivity } from '../activity';
import {
  agencyWorkspaces,
  appointments,
  contacts,
  dealContacts,
  deals,
  memberships,
  pipelineStages,
  resources,
  services
} from '../db/schema';
import { createDeal, moveDeal } from '../deals';
import { subscribe, type EventEnvelope } from '../events';
import { notify } from '../notifications';
import { withTenant } from '../tenancy';
import { dealColumn } from './pipeline';

// SPEC-2-11 subscriber `agency-audit-booked`. A booking on Kynetic's own page lands in the agency
// workspace as a contact (the booking page creates or matches it by phone or email). This puts that
// prospect's deal into Audit pending, tells the call owner, and writes an activity row. Nothing is
// sent to the prospect. Running it twice for the same appointment changes nothing.

export const AUDIT_SERVICE_SLUG = 'audit';
export const AUDIT_BOOKED_SUBSCRIBER = 'agency-audit-booked';
const AUDIT_PENDING_STAGE = 'Contacted';

export type AuditBookedResult =
  | { status: 'moved' | 'created' | 'unchanged'; dealId: string }
  | { status: 'skipped'; reason: string };

export async function handleAuditBooked(
  tenantId: string,
  appointmentId: string
): Promise<AuditBookedResult> {
  return withTenant({ tenantId, role: 'system' }, async (tx) => {
    const [agency] = await tx
      .select({ id: agencyWorkspaces.tenantId })
      .from(agencyWorkspaces)
      .where(eq(agencyWorkspaces.tenantId, tenantId))
      .limit(1);
    if (!agency) return { status: 'skipped', reason: 'not_agency' } as const;
    const [appt] = await tx
      .select({
        id: appointments.id,
        contactId: appointments.contactId,
        dealId: appointments.dealId,
        startsAt: appointments.startsAt,
        slug: services.slug,
        resourceUserId: resources.userId
      })
      .from(appointments)
      .leftJoin(services, eq(services.id, appointments.serviceId))
      .leftJoin(resources, eq(resources.id, appointments.resourceId))
      .where(eq(appointments.id, appointmentId))
      .limit(1);
    if (!appt?.contactId) return { status: 'skipped', reason: 'no_contact' } as const;
    if (appt.slug !== AUDIT_SERVICE_SLUG)
      return { status: 'skipped', reason: 'not_audit' } as const;

    const [contact] = await tx
      .select({ name: contacts.firstName })
      .from(contacts)
      .where(eq(contacts.id, appt.contactId))
      .limit(1);
    const stages = await tx.select().from(pipelineStages).orderBy(asc(pipelineStages.position));
    const auditStage = stages.find((s) => s.name === AUDIT_PENDING_STAGE);
    if (!auditStage) return { status: 'skipped', reason: 'no_stage' } as const;
    const stageName = new Map(stages.map((s) => [s.id, s.name]));

    // Match rule: attach to the prospect's existing open deal; otherwise create one.
    const [existing] = await tx
      .select({ id: deals.id, stageId: deals.stageId })
      .from(deals)
      .innerJoin(dealContacts, eq(dealContacts.dealId, deals.id))
      .where(and(eq(dealContacts.contactId, appt.contactId), isNull(deals.deletedAt)))
      .orderBy(asc(deals.createdAt))
      .limit(1);
    const ctx = { tenantId, role: 'system' as const };
    let result: AuditBookedResult;
    if (!existing) {
      const deal = await createDeal(
        ctx,
        { title: contact?.name ?? 'Audit call', contactId: appt.contactId, source: 'booking_page' },
        { tx }
      );
      await moveDeal(ctx, deal.id, { stageId: auditStage.id }, { tx });
      result = { status: 'created', dealId: deal.id };
    } else if (dealColumn(stageName.get(existing.stageId) ?? '') === 'lead') {
      await moveDeal(ctx, existing.id, { stageId: auditStage.id }, { tx });
      result = { status: 'moved', dealId: existing.id };
    } else {
      result = { status: 'unchanged', dealId: existing.id };
    }
    if (appt.dealId !== result.dealId) {
      await tx
        .update(appointments)
        .set({ dealId: result.dealId })
        .where(eq(appointments.id, appt.id));
      await recordActivity(tx, {
        contactId: appt.contactId,
        dealId: result.dealId,
        type: 'appointment',
        refTable: 'appointments',
        refId: appt.id,
        summary: 'Audit call booked on the Kynetic booking page',
        actor: { type: 'system' }
      });
      // The call owner, when that person is a member of this workspace; otherwise every owner.
      const [member] = appt.resourceUserId
        ? await tx
            .select({ userId: memberships.userId })
            .from(memberships)
            .where(eq(memberships.userId, appt.resourceUserId))
            .limit(1)
        : [];
      await notify(tx, {
        userId: member?.userId ?? null,
        type: 'booked',
        title: `New audit call: ${contact?.name ?? 'prospect'}`,
        body: `Audit call at ${new Date(appt.startsAt).toISOString()}.`,
        link: '/admin/sales'
      });
    }
    return result;
  });
}

export function registerAgencyAuditBookedSubscriber(): void {
  subscribe('appointment.booked', AUDIT_BOOKED_SUBSCRIBER, async (env: EventEnvelope) => {
    const appointmentId = env.payload.appointmentId;
    if (typeof appointmentId !== 'string') return;
    await handleAuditBooked(env.tenantId, appointmentId);
  });
}
