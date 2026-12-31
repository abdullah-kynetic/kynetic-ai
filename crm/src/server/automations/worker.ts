import { and, eq } from 'drizzle-orm';
import { getWorkerDb } from '../db/client';
import {
  automationRuns,
  automationSteps,
  automations,
  automationTemplates,
  contacts,
  pipelineStages,
  tenants
} from '../db/schema';
import { planSendTime, QUOTE_FOLLOWUP_MAX, takeoverStopsAutomation } from './message-rules';
import { enqueue, registerWorker } from '../jobs';
import { getSmsProvider } from '../messaging/provider';
import { sendSms } from '../messaging';
import { subscribe } from '../events';
import { withTenant } from '../tenancy';
import { ModuleDisabledError, requireModule } from '../modules';
import { quoteFollowUpWhen } from './quote-followup-steps';
import type { EmailProvider } from '../adapters/email';
import {
  EmailStepError,
  runEmailStep,
  stepOutcome,
  type StepOutcome
} from '../email/sequence-step';

export type AutomationStepJob = { tenantId: string; runId: string };
const moduleKeys = [
  'alex_core',
  'quote_followup',
  'after_hours',
  'missed_call_textback',
  'reactivation',
  'followup_bundle'
] as const;
type AutomationModule = (typeof moduleKeys)[number];

export async function stopContactRuns(
  tenantId: string,
  contactId: string,
  reason: 'reply' | 'booked' | 'won_lost'
) {
  await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .update(automationRuns)
        .set({
          status:
            reason === 'reply'
              ? 'stopped_reply'
              : reason === 'booked'
                ? 'stopped_booked'
                : 'stopped_won_lost',
          stopReason: reason,
          updatedAt: new Date().toISOString()
        })
        .where(and(eq(automationRuns.contactId, contactId), eq(automationRuns.status, 'active'))),
    { db: getWorkerDb() }
  );
}

/**
 * SPEC-6-03 section 6: an exit event cancels every active run for the contact, so no later step goes
 * out. Idempotent: a repeat finds no active run.
 */
export async function cancelContactRuns(
  tenantId: string,
  contactId: string,
  reason: string,
  opts: { db?: ReturnType<typeof getWorkerDb> } = {}
) {
  await withTenant(
    { tenantId, role: 'system' },
    (tx) =>
      tx
        .update(automationRuns)
        .set({
          status: 'cancelled',
          stopReason: reason,
          nextRunAt: null,
          updatedAt: new Date().toISOString()
        })
        .where(and(eq(automationRuns.contactId, contactId), eq(automationRuns.status, 'active'))),
    { db: opts.db ?? getWorkerDb() }
  );
}

export const CANCEL_EVENTS = [
  ['email.unsubscribed', 'unsubscribed'],
  ['email.suppressed', 'email_suppressed'],
  ['consent.revoked', 'consent_revoked'],
  ['contact.deleted', 'contact_deleted']
] as const;

export function registerAutomationSubscribers() {
  for (const [event, reason] of CANCEL_EVENTS) {
    subscribe(event, `automation-cancel-${event}`, async (env) => {
      const id = env.payload.contactId;
      if (typeof id === 'string') await cancelContactRuns(env.tenantId, id, reason);
    });
  }
  for (const [event, reason] of [
    ['message.received', 'reply'],
    ['appointment.booked', 'booked'],
    ['deal.won', 'won_lost'],
    ['deal.lost', 'won_lost']
  ] as const) {
    subscribe(event, `automation-stop-${event}`, async (env) => {
      const id = env.payload.contactId;
      if (typeof id === 'string') await stopContactRuns(env.tenantId, id, reason);
    });
  }
  subscribe(
    'lead.created',
    'automation-speed-to-lead',
    async (env) => {
      const contactId = env.payload.contactId;
      if (typeof contactId !== 'string') return;
      const { enrollInSequence } = await import('../outbound/sequences');
      await enrollInSequence(
        { tenantId: env.tenantId, role: 'system' },
        { contactId, sequenceKey: 'speed_to_lead' }
      );
    },
    { module: 'alex_core' }
  );
  subscribe(
    'deal.stage_changed',
    'automation-quote-followup',
    async (env) => {
      // A stage move made through the service API never enrolls a follow-up sequence.
      if (env.payload.origin === 'service-api') return;
      const stageId = env.payload.toStageId;
      const contactId = env.payload.contactId;
      if (typeof stageId !== 'string' || typeof contactId !== 'string') return;
      const [stage] = await withTenant(
        { tenantId: env.tenantId, role: 'system' },
        (tx) =>
          tx
            .select({ name: pipelineStages.name })
            .from(pipelineStages)
            .where(eq(pipelineStages.id, stageId))
            .limit(1),
        { db: getWorkerDb() }
      );
      if (stage?.name.toLowerCase() !== 'quoted') return;
      const { enrollInSequence } = await import('../outbound/sequences');
      await enrollInSequence(
        { tenantId: env.tenantId, role: 'system' },
        { contactId, sequenceKey: 'quote_followup' }
      );
    },
    { module: 'quote_followup' }
  );
}

/** Fills the merge fields a step body may hold. Anything else in braces is left out, never sent as typed. */
export function renderStepBody(
  body: string,
  vars: { firstName: string; businessName: string; serviceName?: string }
): string {
  return body.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_m, key: string) =>
    key === 'firstName'
      ? vars.firstName
      : key === 'businessName'
        ? vars.businessName
        : key === 'serviceName'
          ? (vars.serviceName ?? 'your project')
          : ''
  );
}

/**
 * Quote follow-up never sends more than the recipe's `maxAttempts` (default and ceiling four). A
 * stored count of zero or none means the template has no cap of its own (the shop steps).
 */
export function quoteFollowUpCapReached(configMax: unknown, stepsAlreadySent: number): boolean {
  if (typeof configMax !== 'number') return false;
  return stepsAlreadySent >= Math.min(configMax, QUOTE_FOLLOWUP_MAX);
}

export async function deliverAutomationStep(
  job: AutomationStepJob,
  deps: {
    provider?: ReturnType<typeof getSmsProvider>;
    emailProvider?: EmailProvider;
    now?: Date;
  } = {}
) {
  const db = getWorkerDb();
  const loaded = await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    async (tx) => {
      const [run] = await tx
        .select()
        .from(automationRuns)
        .where(and(eq(automationRuns.id, job.runId), eq(automationRuns.status, 'active')))
        .limit(1);
      if (!run) return null;
      if (run.nextRunAt && new Date(run.nextRunAt).getTime() > Date.now()) return null;
      const [step] = await tx
        .select({
          step: automationSteps,
          template: automationTemplates,
          templateKey: automations.templateKey,
          config: automations.config
        })
        .from(automationSteps)
        .innerJoin(automations, eq(automations.id, automationSteps.automationId))
        .leftJoin(automationTemplates, eq(automationTemplates.key, automations.templateKey))
        .where(
          and(
            eq(automationSteps.automationId, run.automationId),
            eq(automationSteps.position, run.currentStep)
          )
        )
        .limit(1);
      return { run, step };
    },
    { db }
  );
  if (!loaded || !loaded.step) {
    if (loaded)
      await withTenant(
        { tenantId: job.tenantId, role: 'system' },
        (tx) =>
          tx
            .update(automationRuns)
            .set({
              status: 'completed',
              nextRunAt: null,
              updatedAt: new Date().toISOString()
            })
            .where(eq(automationRuns.id, job.runId)),
        { db }
      );
    return;
  }
  const { run, step } = loaded;
  const gatedModule = moduleKeys.includes((step.template?.moduleKey ?? '') as AutomationModule)
    ? (step.template!.moduleKey as AutomationModule)
    : null;
  if (!gatedModule) {
    await markRun(job, run.id, 'failed', 'template_module_missing');
    return;
  }
  try {
    await withTenant(
      { tenantId: job.tenantId, role: 'system' },
      (tx) =>
        requireModule({ tenantId: job.tenantId, role: 'system' }, gatedModule, {
          tx
        }),
      { db }
    );
  } catch (error) {
    if (!(error instanceof ModuleDisabledError)) throw error;
    await markRun(job, run.id, 'stopped_module_off', 'module_disabled');
    return;
  }
  // Human takeover: while a person owns the conversation, automation stops for this contact.
  const [live] = await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    (tx) =>
      tx
        .select({
          aiPausedAt: contacts.aiPausedAt,
          firstName: contacts.firstName,
          timezone: contacts.timezone
        })
        .from(contacts)
        .where(eq(contacts.id, run.contactId))
        .limit(1),
    { db }
  );
  if (live && takeoverStopsAutomation(live)) {
    await markRun(job, run.id, 'cancelled', 'human_takeover');
    return;
  }
  if (
    step.templateKey === 'quote_followup' &&
    quoteFollowUpCapReached(
      (step.config as Record<string, unknown> | null)?.maxAttempts,
      run.currentStep - 1
    )
  ) {
    await withTenant(
      { tenantId: job.tenantId, role: 'system' },
      (tx) =>
        tx
          .update(automationRuns)
          .set({
            status: 'completed',
            nextRunAt: null,
            updatedAt: new Date().toISOString()
          })
          .where(eq(automationRuns.id, run.id)),
      { db }
    );
    return;
  }
  if (step.step.channel === 'email') {
    // SPEC-6-03: the same email step the HTTP send endpoint runs, gated and exactly once per step.
    let outcome: StepOutcome;
    try {
      const r = await runEmailStep(
        { tenantId: job.tenantId, role: 'system' },
        {
          contactId: run.contactId,
          runId: run.id,
          stepKey: String(step.step.position),
          config: step.step.config,
          owningModule: gatedModule
        },
        { provider: deps.emailProvider, now: deps.now }
      );
      outcome = stepOutcome(r);
    } catch (error) {
      if (!(error instanceof EmailStepError)) throw error;
      outcome = { kind: 'fail', reason: `email_${error.code.toLowerCase()}` };
    }
    if (outcome.kind === 'retry') return retryStep(job, run.id, step.step.position, outcome.at);
    if (outcome.kind === 'cancel') return markRun(job, run.id, 'cancelled', outcome.reason);
    if (outcome.kind === 'fail') return markRun(job, run.id, 'failed', outcome.reason);
    return advanceRun(job, run, step.templateKey);
  }
  if (step.step.channel !== 'sms') {
    await markRun(job, run.id, 'failed', `unsupported_channel:${step.step.channel}`);
    return;
  }
  const outboundModule: AutomationModule = moduleKeys.includes(
    (step.template?.moduleKey ?? 'quote_followup') as AutomationModule
  )
    ? (step.template?.moduleKey as AutomationModule)
    : 'quote_followup';
  const [tenantRow] = await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    (tx) =>
      tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, job.tenantId)).limit(1),
    { db }
  );
  const result = await sendSms(
    { tenantId: job.tenantId, role: 'system' },
    {
      contactId: run.contactId,
      module: outboundModule,
      body: renderStepBody(step.step.body, {
        firstName: live?.firstName || 'there',
        businessName: tenantRow?.name ?? 'us'
      }),
      idempotencyKey: `automation:${run.id}:${step.step.position}`,
      actor: { type: 'automation' }
    },
    { provider: deps.provider ?? getSmsProvider(), now: deps.now }
  );
  if (result.status === 'blocked' && result.retryAt) {
    await retryStep(job, run.id, step.step.position, result.retryAt);
    return;
  }
  if (result.status === 'failed') {
    await markRun(job, run.id, 'failed', `sms_${result.errorCode}`);
    return;
  }
  if (result.status === 'blocked') {
    await markRun(job, run.id, 'failed', `sms_blocked:${result.reason}`);
    return;
  }
  await advanceRun(job, run, step.templateKey);
}

async function retryStep(job: AutomationStepJob, runId: string, position: number, at: Date) {
  await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    async (tx) => {
      await tx
        .update(automationRuns)
        .set({
          nextRunAt: at.toISOString(),
          updatedAt: new Date().toISOString()
        })
        .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'active')));
      await enqueue('automation.step', job, {
        tx,
        startAfter: at,
        singletonKey: `automation:${runId}:${position}:retry`
      });
    },
    { db: getWorkerDb() }
  );
}

/** Moves a run to its next step (or completes it) after a step's message went out. */
async function advanceRun(
  job: AutomationStepJob,
  run: typeof automationRuns.$inferSelect,
  templateKey: string | null
) {
  const db = getWorkerDb();
  await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    async (tx) => {
      const [next] = await tx
        .select({ id: automationSteps.id, delay: automationSteps.delayMinutes })
        .from(automationSteps)
        .where(
          and(
            eq(automationSteps.automationId, run.automationId),
            eq(automationSteps.position, run.currentStep + 1)
          )
        )
        .limit(1);
      // Quote follow-up delays are on the enrollment clock (1 hour, day 1, 3, 7, 14).
      // Every other sequence still waits its delay after the message that just went out.
      const scheduled = next
        ? templateKey === 'quote_followup'
          ? quoteFollowUpWhen(new Date(run.createdAt), next.delay)
          : new Date(Date.now() + next.delay * 60_000)
        : null;
      let nextAt = scheduled && scheduled.getTime() < Date.now() ? new Date() : scheduled;
      // Quiet hours: a step due outside 08:00 to 21:00 lead-local moves to the next open time.
      if (nextAt) {
        const [c] = await tx
          .select({ timezone: contacts.timezone })
          .from(contacts)
          .where(eq(contacts.id, run.contactId))
          .limit(1);
        nextAt = planSendTime(nextAt, c?.timezone).at;
      }
      await tx
        .update(automationRuns)
        .set({
          currentStep: run.currentStep + 1,
          nextRunAt: nextAt?.toISOString() ?? null,
          status: next ? 'active' : 'completed',
          updatedAt: new Date().toISOString()
        })
        .where(and(eq(automationRuns.id, run.id), eq(automationRuns.status, 'active')));
      if (next)
        await enqueue('automation.step', job, {
          tx,
          startAfter: nextAt!,
          singletonKey: `automation:${run.id}:${run.currentStep + 1}`
        });
    },
    { db }
  );
}

async function markRun(
  job: AutomationStepJob,
  runId: string,
  status: 'failed' | 'stopped_module_off' | 'cancelled',
  reason: string
) {
  await withTenant(
    { tenantId: job.tenantId, role: 'system' },
    (tx) =>
      tx
        .update(automationRuns)
        .set({
          status,
          stopReason: reason,
          nextRunAt: null,
          updatedAt: new Date().toISOString()
        })
        .where(and(eq(automationRuns.id, runId), eq(automationRuns.status, 'active'))),
    { db: getWorkerDb() }
  );
}

export async function registerAutomationWorker() {
  await registerWorker<AutomationStepJob>('automation.step', (job) => deliverAutomationStep(job));
}
