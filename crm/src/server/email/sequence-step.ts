import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { EmailProvider } from '../adapters/email';
import { getWorkerDb, type Db } from '../db/client';
import { emailSenders, emailSendingDomains, emailTemplates, messages } from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { describeBlock, sendEmailToContact, type ComposeBlockReason } from '../messaging';
import type { OutboundGateOpts, OutboundModule } from '../outbound';
import type { OutboundInitiator } from '../outbound/types';
import { GATE_RULES_VERSION } from '../outbound/types';
import { withSystem, withTenant, type TenantContextInput } from '../tenancy';
import { createLinkToken, trackedUrl } from './link-token';
import { buildMarketingEnvelope } from './marketing-headers';
import { parseTemplateBlocks, type TemplateKind } from './template-blocks';
import { renderTemplate, TemplateRenderError } from './template-render';
import { trackingSettings } from './templates';

// SPEC-6-03: the email step, defined once. The portal's own automation worker and the gated HTTP send
// endpoint both call `runEmailStep`, so a step behaves the same whichever engine runs the recipe. Every
// send goes through `sendEmailToContact` (gate, then suppression, then provider). It never sends to a
// contact without stored email consent: the gate refuses that on every module, so a step cannot be
// used for cold outreach.

export const emailStepConfigSchema = z.strictObject({
  templateId: z.uuid(),
  stream: z.enum(['marketing', 'system']),
  senderId: z.uuid().optional(),
  subjectOverride: z.string().trim().min(1).max(200).optional(),
  /** Always true. Present so a stored config says so out loud; `false` is rejected. */
  requireConsent: z.literal(true).default(true)
});
export type EmailStepConfig = z.output<typeof emailStepConfigSchema>;

export type EmailStepInput = {
  contactId: string;
  runId: string;
  stepKey: string;
  config: unknown;
  /** Module that owns a system-stream step (a marketing step always runs under `email_marketing`). */
  owningModule: OutboundModule;
  initiator?: OutboundInitiator;
};

export type EmailStepErrorCode = 'TEMPLATE_NOT_FOUND' | 'SENDER_NOT_VERIFIED' | 'VALIDATION_FAILED';

export class EmailStepError extends Error {
  constructor(
    readonly code: EmailStepErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'EmailStepError';
  }
}

export type EmailStepResult = {
  decision: 'allowed' | 'denied';
  ruleCode: string | null;
  ruleVersion: string;
  reasonText: string | null;
  retryAt: string | null;
  status: 'sent' | 'blocked' | 'failed';
  messageId: string | null;
  /** True when this run step had already produced a message: the first result comes back. */
  replayed: boolean;
  errorCode?: string;
};

export type EmailStepDeps = {
  db?: Db;
  now?: Date;
  provider?: EmailProvider;
  gate?: OutboundGateOpts;
};

const stepKeySchema = z.string().min(1).max(64);

/** A marketing step needs the marketing flag on, like broadcasts (SPEC-6-03 section 8, Q-13). */
const MARKETING_OFF = 'email_marketing_off';

function denied(code: string, retryAt?: Date): EmailStepResult {
  const text =
    code === MARKETING_OFF
      ? 'Marketing email is switched off for now, so this step did not send.'
      : describeBlock(code as ComposeBlockReason, 'email', retryAt);
  return {
    decision: 'denied',
    ruleCode: code,
    ruleVersion: GATE_RULES_VERSION,
    reasonText: text,
    retryAt: retryAt ? retryAt.toISOString() : null,
    status: 'blocked',
    messageId: null,
    replayed: false
  };
}

type Sender = {
  fromName: string;
  fromAddress: string;
  businessAddress: string | null;
};

/** A verified sender of this tenant on the step's stream. RLS hides other tenants' senders. */
async function loadSender(
  ctx: TenantContextInput,
  config: EmailStepConfig,
  db?: Db
): Promise<Sender | null> {
  const rows = await withTenant(
    ctx,
    (tx) =>
      tx
        .select({
          id: emailSenders.id,
          fromName: emailSenders.fromName,
          local: emailSenders.localPart,
          domain: emailSendingDomains.domain,
          status: emailSendingDomains.status,
          isDefault: emailSenders.isDefault,
          businessAddress: emailSenders.businessAddress
        })
        .from(emailSenders)
        .innerJoin(emailSendingDomains, eq(emailSendingDomains.id, emailSenders.domainId))
        .where(
          and(
            eq(emailSenders.tenantId, ctx.tenantId),
            eq(emailSenders.stream, config.stream),
            config.senderId ? eq(emailSenders.id, config.senderId) : undefined
          )
        ),
    { db }
  );
  const pick = config.senderId ? rows[0] : (rows.find((r) => r.isDefault) ?? rows[0]);
  if (!pick || pick.status !== 'verified') return null;
  return {
    fromName: pick.fromName,
    fromAddress: `${pick.local}@${pick.domain}`,
    businessAddress: pick.businessAddress
  };
}

async function priorResult(
  ctx: TenantContextInput,
  runId: string,
  stepKey: string,
  db?: Db
): Promise<EmailStepResult | null> {
  const [row] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select({
          id: messages.id,
          status: messages.status,
          errorCode: messages.errorCode
        })
        .from(messages)
        .where(and(eq(messages.automationRunId, runId), eq(messages.automationStepKey, stepKey)))
        .limit(1),
    { db }
  );
  if (!row) return null;
  if (row.status === 'queued') {
    // Another call is sending this step right now (or stopped between saving and sending). Say so
    // honestly and ask the caller to come back, instead of reporting an email that may not have gone.
    return {
      decision: 'allowed',
      ruleCode: 'step_in_progress',
      ruleVersion: GATE_RULES_VERSION,
      reasonText: 'This step is already being sent.',
      retryAt: new Date(Date.now() + 60_000).toISOString(),
      status: 'blocked',
      messageId: row.id,
      replayed: true
    };
  }
  const failed = row.status === 'failed';
  return {
    decision: 'allowed',
    ruleCode: null,
    ruleVersion: GATE_RULES_VERSION,
    reasonText: null,
    retryAt: null,
    status: failed ? 'failed' : 'sent',
    messageId: row.id,
    replayed: true,
    ...(failed && row.errorCode ? { errorCode: row.errorCode } : {})
  };
}

/** Only a second row for the same run step is a replay; any other unique violation is a real error. */
const isStepReplayViolation = (e: unknown): boolean => {
  const err = e as {
    code?: string;
    constraint_name?: string;
    cause?: { code?: string; constraint_name?: string };
  };
  const c = err?.cause?.code === '23505' ? err.cause : err;
  return c?.code === '23505' && c.constraint_name === 'messages_automation_step_key';
};

/**
 * Runs one email step for one contact. Exactly once per (runId, stepKey): a repeat returns the first
 * result, and the provider gets `runId:stepKey` as its idempotency key. A gate deny returns its rule
 * code and sends nothing. Throws `EmailStepError` for a bad config, a template or sender this tenant
 * does not own (or that is gone), before anything is sent.
 */
export async function runEmailStep(
  ctx: TenantContextInput,
  input: EmailStepInput,
  deps: EmailStepDeps = {}
): Promise<EmailStepResult> {
  const parsed = emailStepConfigSchema.safeParse(input.config);
  if (!parsed.success || !stepKeySchema.safeParse(input.stepKey).success) {
    throw new EmailStepError('VALIDATION_FAILED', 'This email step is not set up correctly.');
  }
  const config = parsed.data;
  const db = deps.db;
  const now = deps.now ?? new Date();
  const env = getEnv();

  const prior = await priorResult(ctx, input.runId, input.stepKey, db);
  if (prior) return prior;

  const template = await withTenant(
    ctx,
    async (tx) => {
      const [t] = await tx
        .select()
        .from(emailTemplates)
        .where(
          and(
            eq(emailTemplates.id, config.templateId),
            eq(emailTemplates.tenantId, ctx.tenantId),
            isNull(emailTemplates.archivedAt)
          )
        )
        .limit(1);
      if (!t) return null;
      return { t, tracking: await trackingSettings(tx) };
    },
    { db }
  );
  if (!template) throw new EmailStepError('TEMPLATE_NOT_FOUND', 'The email template is gone.');
  const kind = template.t.kind as TemplateKind;
  if (kind !== config.stream) {
    throw new EmailStepError(
      'VALIDATION_FAILED',
      'The template type does not match the step (marketing or system).'
    );
  }
  const blocks = parseTemplateBlocks(kind, template.t.blocks);
  if (!blocks.ok) throw new EmailStepError('VALIDATION_FAILED', 'The template has problems.');

  const sender = await loadSender(ctx, config, db);
  if (!sender && (config.stream === 'marketing' || config.senderId)) {
    throw new EmailStepError('SENDER_NOT_VERIFIED', 'Verify your sending domain first.');
  }
  if (config.stream === 'marketing') {
    if (!env.EMAIL_BROADCASTS_ENABLED) return denied(MARKETING_OFF);
    if (!sender?.businessAddress?.trim() || !env.EMAIL_UNSUB_SECRET) {
      throw new EmailStepError(
        'SENDER_NOT_VERIFIED',
        'Marketing email needs a business address on the sender.'
      );
    }
  }

  const linkSecret = env.EMAIL_LINK_SECRET;
  const track = Boolean(linkSecret) && template.tracking.trackClicks;
  const gateModule: OutboundModule =
    config.stream === 'marketing' ? 'email_marketing' : input.owningModule;

  let r;
  try {
    r = await sendEmailToContact(
      ctx,
      {
        contactId: input.contactId,
        module: gateModule,
        purpose: config.stream === 'marketing' ? 'marketing' : 'sequence',
        subject: config.subjectOverride ?? template.t.subject,
        body: '',
        idempotencyKey: `${input.runId}:${input.stepKey}`,
        actor: { type: 'automation' },
        stream: config.stream,
        from: sender ? { name: sender.fromName, address: sender.fromAddress } : undefined,
        link: {
          automationRunId: input.runId,
          automationStepKey: input.stepKey,
          templateId: template.t.id
        },
        compose: ({ to, messageId, tenantName, firstName }) => {
          const business = tenantName;
          let footerUrl: string | null = null;
          let headers: Record<string, string> | undefined;
          if (config.stream === 'marketing') {
            const envelope = buildMarketingEnvelope({
              secret: env.EMAIL_UNSUB_SECRET,
              baseUrl: env.APP_BASE_URL,
              tenantId: ctx.tenantId,
              address: to.toLowerCase(),
              businessName: business,
              businessAddress: sender!.businessAddress,
              now
            });
            headers = envelope.headers;
            footerUrl = envelope.footerText.split('Unsubscribe: ')[1] ?? null;
          }
          const out = renderTemplate({
            kind,
            subject: config.subjectOverride ?? template.t.subject,
            preheader: template.t.preheader,
            blocks: blocks.blocks,
            merge: {
              first_name: firstName || 'there',
              business_name: business
            },
            footer: {
              businessName: business,
              businessAddress: sender?.businessAddress ?? null,
              unsubscribeUrl: footerUrl
            },
            track: track
              ? (index) =>
                  trackedUrl(
                    env.APP_BASE_URL,
                    createLinkToken(linkSecret!, {
                      tenantId: ctx.tenantId,
                      messageId,
                      index
                    })
                  )
              : undefined
          });
          return {
            subject: out.subject,
            html: out.html,
            text: out.text,
            headers,
            linkMap: out.links,
            tags: [
              { name: 'stream', value: config.stream },
              { name: 'purpose', value: 'sequence' }
            ]
          };
        }
      },
      {
        now,
        provider: deps.provider,
        gate: { ...deps.gate, initiator: input.initiator }
      }
    );
  } catch (e) {
    if (isStepReplayViolation(e)) {
      const again = await priorResult(ctx, input.runId, input.stepKey, db);
      if (again) return again;
    }
    if (e instanceof TemplateRenderError) {
      throw new EmailStepError('VALIDATION_FAILED', e.message);
    }
    throw e;
  }

  if (r.status === 'blocked') return denied(r.reason, r.retryAt);
  if (r.status === 'sent') {
    await withTenant(
      ctx,
      (tx) =>
        emitEvent(tx, {
          name: 'email.sequence_step_sent',
          tenantId: ctx.tenantId,
          actor: { type: 'automation' },
          payload: {
            runId: input.runId,
            stepKey: input.stepKey,
            messageId: r.messageId
          }
        }),
      { db }
    );
  }
  return {
    decision: 'allowed',
    ruleCode: null,
    ruleVersion: GATE_RULES_VERSION,
    reasonText: null,
    retryAt: null,
    status: r.status,
    messageId: r.messageId,
    replayed: false,
    ...(r.status === 'failed' ? { errorCode: r.errorCode } : {})
  };
}

/** Contact-level reasons that mean no later step may ever send: the run is cancelled. */
const CANCEL_REASONS = new Set([
  'email_suppressed',
  'opted_out',
  'consent_revoked',
  'no_consent',
  'internal_dnc',
  'no_address'
]);

export type StepOutcome =
  | { kind: 'advance' }
  | { kind: 'retry'; at: Date }
  | { kind: 'cancel'; reason: string }
  | { kind: 'fail'; reason: string };

/**
 * SPEC-6-03 section 6: what the engine does with a step result. A deny that carries `retryAt` (quiet
 * hours) reschedules the step to that time; a contact-level deny (suppressed, no consent) cancels the
 * run; anything else fails it with the reason.
 */
export function stepOutcome(r: EmailStepResult): StepOutcome {
  if (r.status === 'sent') return { kind: 'advance' };
  if (r.status === 'failed') return { kind: 'fail', reason: `email_${r.errorCode ?? 'failed'}` };
  if (r.retryAt) return { kind: 'retry', at: new Date(r.retryAt) };
  const code = r.ruleCode ?? 'blocked';
  if (CANCEL_REASONS.has(code)) return { kind: 'cancel', reason: code };
  return { kind: 'fail', reason: `email_blocked:${code}` };
}

/** How long a sequence step may sit `queued` before the sweep fails it (KI-056). */
export const STUCK_QUEUED_LIMIT_MS = 15 * 60_000;

/**
 * KI-056 (S3-11): fails sequence email rows left `queued` past the limit, so the run's next retry
 * sees `failed` instead of "in progress" forever. Only rows that belong to an automation step are
 * touched. Returns how many rows were failed.
 */
export async function sweepStuckQueuedSteps(
  opts: { db?: Db; now?: Date; limitMs?: number } = {}
): Promise<number> {
  const now = opts.now ?? new Date();
  const cutoff = new Date(now.getTime() - (opts.limitMs ?? STUCK_QUEUED_LIMIT_MS)).toISOString();
  const db = opts.db ?? getWorkerDb();
  const tenantIds = await withSystem(
    async (tx) =>
      (
        await tx.execute<{ tenant_id: string }>(
          sql`select tenant_id from stuck_queued_step_tenants(${cutoff}::timestamptz)`
        )
      ).map((r) => r.tenant_id),
    { db }
  );
  let failed = 0;
  for (const tenantId of tenantIds) {
    const rows = (await withTenant(
      { tenantId, role: 'system' },
      (tx) =>
        tx.execute(
          sql`UPDATE messages SET status = 'failed', error_code = 'stuck_queued',
                error_message = 'The step stayed queued and was failed by the sweep.'
              WHERE tenant_id = ${tenantId} AND status = 'queued' AND automation_run_id IS NOT NULL
                AND automation_step_key IS NOT NULL AND created_at < ${cutoff}::timestamptz
              RETURNING id`
        ),
      { db }
    )) as unknown as { id: string }[];
    failed += rows.length;
  }
  return failed;
}
