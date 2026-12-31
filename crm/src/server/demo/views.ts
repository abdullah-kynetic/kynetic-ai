import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { audit } from '../audit';
import { checkOutbound } from '../outbound';
import type { Db, Tx } from '../db/client';
import {
  automationRuns,
  automations,
  automationSteps,
  consents,
  contacts,
  deals,
  messages,
  pipelineStages,
  pipelines
} from '../db/schema';
import { AppError } from '../errors';
import { requireModule } from '../modules';
import { withTenant, type TenantContextInput } from '../tenancy';
import {
  renderTemplate,
  SAMPLE_BATCH,
  SPEED_TO_LEAD_TEXT,
  REACTIVATION_TEXT,
  type SampleContact
} from './sample-remodeling';

type Opts = { db?: Db; now?: Date };
const run = <T>(ctx: TenantContextInput, opts: Opts, fn: (tx: Tx) => Promise<T>) =>
  withTenant(ctx, fn, { db: opts.db });

// ---------------------------------------------------------------- D04 quote follow-ups

export type FollowUpStepView = {
  position: number;
  delayMinutes: number;
  body: string;
  state: 'sent' | 'next' | 'pending';
};
export type FollowUpView = {
  id: string;
  customerName: string;
  dealTitle: string | null;
  valueCents: number | null;
  status: string;
  stopReason: string | null;
  nextRunAt: string | null;
  replied: boolean;
  stoppable: boolean;
  steps: FollowUpStepView[];
};

/** Quote follow-up runs with their steps in order, marked Sent, Next or Pending. */
export async function getQuoteFollowUps(
  ctx: TenantContextInput,
  opts: Opts = {}
): Promise<FollowUpView[]> {
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'quote_followup', { tx });
    const rows = await tx
      .select({
        id: automationRuns.id,
        automationId: automationRuns.automationId,
        status: automationRuns.status,
        stopReason: automationRuns.stopReason,
        currentStep: automationRuns.currentStep,
        nextRunAt: automationRuns.nextRunAt,
        first: contacts.firstName,
        last: contacts.lastName,
        dealTitle: deals.title,
        value: deals.valueCents
      })
      .from(automationRuns)
      .innerJoin(automations, eq(automations.id, automationRuns.automationId))
      .innerJoin(contacts, eq(contacts.id, automationRuns.contactId))
      .leftJoin(deals, eq(deals.id, automationRuns.dealId))
      .where(and(eq(automations.kind, 'template'), eq(automations.templateKey, 'quote_followup')))
      .orderBy(desc(automationRuns.createdAt))
      .limit(200);
    const ids = [...new Set(rows.map((r) => r.automationId))];
    const steps = ids.length
      ? await tx
          .select()
          .from(automationSteps)
          .where(inArray(automationSteps.automationId, ids))
          .orderBy(asc(automationSteps.position))
      : [];
    return rows.map((r) => {
      const active = r.status === 'active';
      return {
        id: r.id,
        customerName: `${r.first} ${r.last ?? ''}`.trim(),
        dealTitle: r.dealTitle,
        valueCents: r.value,
        status: r.status,
        stopReason: r.stopReason,
        nextRunAt: r.nextRunAt,
        replied: r.status === 'stopped_reply',
        stoppable: active,
        steps: steps
          .filter((s) => s.automationId === r.automationId)
          .map((s) => ({
            position: s.position,
            delayMinutes: s.delayMinutes,
            body: s.body,
            state:
              s.position < r.currentStep
                ? ('sent' as const)
                : active && s.position === r.currentStep
                  ? ('next' as const)
                  : ('pending' as const)
          }))
      };
    });
  });
}

/** The Stop button. Only an active run can be stopped; nothing else is touched. */
export async function stopQuoteFollowUp(
  ctx: TenantContextInput,
  runId: string,
  opts: Opts = {}
): Promise<{ stopped: boolean }> {
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin')
    throw new AppError('FORBIDDEN');
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'quote_followup', { tx });
    const updated = await tx
      .update(automationRuns)
      .set({
        status: 'stopped_manual',
        stopReason: 'manual',
        nextRunAt: null,
        updatedAt: (opts.now ?? new Date()).toISOString()
      })
      .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'active')))
      .returning({ id: automationRuns.id });
    if (updated.length === 0) return { stopped: false };
    await audit(tx, {
      action: 'automation_run.stop',
      entity: 'automation_run',
      entityId: runId,
      after: { status: 'stopped_manual' }
    });
    return { stopped: true };
  });
}

// ---------------------------------------------------------------- D05 reactivation preview

export type ReactivationPreview = {
  audienceSource: string;
  requested: number;
  pastCustomers: number;
  pastLeads: number;
  eligible: number;
  blocked: number;
  message: string;
  /** Always false. The preview never launches anything. */
  canLaunch: false;
};

/**
 * The audience, how many pass the consent check, and the message. Read only. A contact counts as
 * eligible with a current written consent and no do-not-call or AI stop; the real launch runs the
 * full gate again per contact and is never started from here.
 */
export async function getReactivationPreview(
  ctx: TenantContextInput,
  opts: Opts & { businessName?: string } = {}
): Promise<ReactivationPreview> {
  return run(ctx, opts, async (tx) => {
    await requireModule(ctx, 'reactivation', { tx });
    const audience = and(
      eq(contacts.source, 'past_customer_import'),
      isNull(contacts.deletedAt),
      isNull(contacts.mergedIntoId)
    );
    const [counts] = await tx
      .select({
        requested: sql<number>`count(*)::int`,
        customers: sql<number>`count(*) filter (where 'past-customer' = any(contacts.tags))::int`,
        leads: sql<number>`count(*) filter (where 'past-lead' = any(contacts.tags))::int`,
        eligible: sql<number>`count(*) filter (where contacts.do_not_call_at is null
          and contacts.ai_contact_stopped_at is null and exists (
            select 1 from consents c where c.contact_id = contacts.id
              and c.kind = 'express_written' and c.revoked_at is null))::int`
      })
      .from(contacts)
      .where(audience);
    const requested = counts?.requested ?? 0;
    const eligible = counts?.eligible ?? 0;
    return {
      audienceSource: 'past_customer_import',
      requested,
      pastCustomers: counts?.customers ?? 0,
      pastLeads: counts?.leads ?? 0,
      eligible,
      blocked: requested - eligible,
      message: renderTemplate(REACTIVATION_TEXT, {
        businessName: opts.businessName ?? 'Sample Remodeling Co.',
        firstName: 'Dana'
      }),
      canLaunch: false
    };
  });
}

// ---------------------------------------------------------------- D02 simulate a form lead

export type SimulatedLead = {
  contactId: string;
  dealId: string;
  messageId: string;
  gate: 'denied' | 'allowed';
  gateReason: string | null;
};

const SIM_FIRST = ['Avery', 'Blake', 'Cory', 'Dale', 'Ellis', 'Fran', 'Glen', 'Hale'];

/**
 * Demo-tenant action: a sample web-form lead lands, the first text is drafted, and the outbound
 * gate is asked. With sending off it denies, so the draft stays queued and nothing is sent. The name
 * is a first name plus last initial and the phone is in the 555-01xx block.
 */
export async function simulateFormLead(
  ctx: TenantContextInput,
  input: { service?: string; seq: number; businessName?: string },
  opts: Opts = {}
): Promise<SimulatedLead> {
  const now = opts.now ?? new Date();
  const n = ((input.seq % 100) + 100) % 100;
  const first = SIM_FIRST[n % SIM_FIRST.length]!;
  const last = `${'PQRSTUVWXYZ'[n % 11]}.`;
  const phone = `+1312555${String(150 + (n % 50)).padStart(4, '0')}`;
  const service = input.service ?? 'Kitchen remodel';
  const created = await run(ctx, opts, async (tx) => {
    const [pipeline] = await tx
      .select({ id: pipelines.id })
      .from(pipelines)
      .where(eq(pipelines.isDefault, true))
      .limit(1);
    const [stage] = pipeline
      ? await tx
          .select({ id: pipelineStages.id })
          .from(pipelineStages)
          .where(
            and(eq(pipelineStages.pipelineId, pipeline.id), eq(pipelineStages.name, 'New lead'))
          )
          .limit(1)
      : [];
    if (!pipeline || !stage) throw new AppError('CONFLICT', { message: 'No New lead stage.' });
    const [contact] = await tx
      .insert(contacts)
      .values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        firstName: first,
        lastName: last,
        primaryPhoneE164: phone,
        phones: [phone],
        primaryEmail: `simulated-${n}@example.com`,
        emails: [`simulated-${n}@example.com`],
        source: 'web_form',
        status: 'new',
        importedSource: SAMPLE_BATCH,
        externalId: `sample-sim-${now.getTime()}-${n}`
      })
      .returning({ id: contacts.id });
    await tx.insert(consents).values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      contactId: contact!.id,
      channel: 'sms',
      kind: 'express_written',
      source: 'sample_data',
      capturedText: 'Sample consent. Demo only.',
      wordingVersion: 'sample-v1'
    });
    const [deal] = await tx
      .insert(deals)
      .values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        pipelineId: pipeline.id,
        stageId: stage.id,
        title: `${service} - ${last}`,
        serviceType: service,
        source: 'web_form',
        position: `y${String(now.getTime()).slice(-8)}`,
        importedSource: SAMPLE_BATCH
      })
      .returning({ id: deals.id });
    return { contactId: contact!.id, dealId: deal!.id };
  });

  // The gate decides. With sending off it denies and records why; it never calls a provider.
  const decision = await checkOutbound(
    ctx,
    { contactId: created.contactId, channel: 'sms', module: 'alex_core', purpose: 'speed_to_lead' },
    now,
    { db: opts.db, outboundEnabled: false }
  );
  const messageId = await run(ctx, opts, async (tx) => {
    const [row] = await tx
      .insert(messages)
      .values({
        tenantId: sql`app_tenant_id()` as unknown as string,
        contactId: created.contactId,
        dealId: created.dealId,
        channel: 'sms',
        direction: 'outbound',
        actorType: 'automation',
        fromAddress: '+15555550100',
        toAddress: phone,
        body: renderTemplate(SPEED_TO_LEAD_TEXT, {
          firstName: first,
          businessName: input.businessName ?? 'Sample Remodeling Co.',
          serviceName: service.toLowerCase()
        }),
        status: 'queued'
      })
      .returning({ id: messages.id });
    return row!.id;
  });
  return {
    ...created,
    messageId,
    gate: decision.allowed ? 'allowed' : 'denied',
    gateReason: decision.allowed ? null : decision.reason
  };
}

export type { SampleContact };
