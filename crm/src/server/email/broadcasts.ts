import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { recordActivity } from '../activity';
import { z } from 'zod';
import type { EmailProvider } from '../adapters/email';
import { ProviderError } from '../adapters/errors';
import type { Db, Tx } from '../db/client';
import {
  contacts,
  emailBroadcastRecipients,
  emailBroadcasts,
  emailSenders,
  emailSendingDomains,
  emailStreamStats,
  messages,
  tenantModules,
  tenants
} from '../db/schema';
import { getEnv } from '../env';
import { emitEvent } from '../events';
import { requireModule } from '../modules';
import { checkOutbound, type OutboundGateOpts } from '../outbound';
import { resolveEmailProvider } from '../messaging/email';
import { withTenant, type TenantContextInput } from '../tenancy';
import {
  broadcastDailyCapacity,
  effectiveCap,
  finishDelayDays,
  marketingRemaining,
  warmupCap,
  type BudgetLimits
} from './budget';
import { checkSendingDomain } from './domains';
import { isEmailSuppressed } from './events';
import { listBroadcastsIn, type BroadcastSummary } from './broadcast-views';
import { buildMarketingEnvelope } from './marketing-headers';
import { recordPlatformSend, platformUsageView } from './platform-usage';
import {
  bodySnapshotSchema,
  MAX_BODY_BYTES,
  renderBody,
  renderSubject,
  unknownMergeFields,
  type BodySnapshot
} from './render';
import { previewSegmentIn, resolveSegment, segmentSchema, type Segment } from './segment';
import { checkStreamAllowed, recordStreamCounts } from './stream-health';
import { raiseUpgradeAlerts } from './upgrade-alerts';

// SPEC-6-02: broadcasts. A tenant sends one email to a segment of its own consenting contacts, on a
// schedule, throttled. Every recipient passes `checkOutbound`, the marketing suppression check and the
// domain check at send time, and a deny becomes a `skipped` row with its reason, never a silent drop.
// Nothing here calls a provider unless EMAIL_BROADCASTS_ENABLED is on and the gate allows it.

export type BroadcastErrorCode =
  | 'VALIDATION_FAILED'
  | 'MODULE_OFF'
  | 'SENDER_NOT_VERIFIED'
  | 'PRECONDITION'
  | 'CONFLICT'
  | 'NOT_FOUND'
  | 'OUTBOUND_DISABLED';

export class BroadcastError extends Error {
  constructor(
    readonly code: BroadcastErrorCode,
    message: string,
    readonly blockers: string[] = []
  ) {
    super(message);
    this.name = 'BroadcastError';
  }
}

export type BroadcastDeps = { db?: Db; now?: Date; provider?: EmailProvider | null };
export const BATCH_SIZE = 100;
const DAY_MS = 86_400_000;

type Broadcast = typeof emailBroadcasts.$inferSelect;

function limitsFromEnv(): BudgetLimits {
  const e = getEnv();
  return {
    daily: e.EMAIL_PLATFORM_DAILY_LIMIT,
    monthly: e.EMAIL_PLATFORM_MONTHLY_LIMIT,
    systemReserve: e.EMAIL_SYSTEM_RESERVE_DAILY
  };
}

async function load(tx: Tx, id: string): Promise<Broadcast> {
  const [row] = await tx.select().from(emailBroadcasts).where(eq(emailBroadcasts.id, id)).limit(1);
  if (!row) throw new BroadcastError('NOT_FOUND', 'Broadcast not found.');
  return row;
}

async function setStatus(
  tx: Tx,
  id: string,
  from: string[],
  patch: Partial<typeof emailBroadcasts.$inferInsert>,
  now: Date
): Promise<Broadcast | null> {
  const [row] = await tx
    .update(emailBroadcasts)
    .set({ ...patch, updatedAt: now.toISOString() })
    .where(and(eq(emailBroadcasts.id, id), inArray(emailBroadcasts.status, from)))
    .returning();
  return row ?? null;
}

async function refreshCounts(tx: Tx, id: string): Promise<Record<string, unknown>> {
  const rows = await tx
    .select({
      status: emailBroadcastRecipients.status,
      reason: emailBroadcastRecipients.skipReason,
      n: sql<number>`count(*)::int`
    })
    .from(emailBroadcastRecipients)
    .where(eq(emailBroadcastRecipients.broadcastId, id))
    .groupBy(emailBroadcastRecipients.status, emailBroadcastRecipients.skipReason);
  const counts: Record<string, unknown> = {
    queued: 0,
    sent: 0,
    delivered: 0,
    bounced: 0,
    complained: 0,
    skipped: 0,
    failed: 0
  };
  const byReason: Record<string, number> = {};
  for (const r of rows) {
    counts[r.status] = (Number(counts[r.status]) || 0) + r.n;
    if (r.status === 'skipped') byReason[r.reason ?? 'unknown'] = r.n;
  }
  counts.skipped_by_reason = byReason;
  await tx.update(emailBroadcasts).set({ counts }).where(eq(emailBroadcasts.id, id));
  return counts;
}

// ---------------------------------------------------------------------------------------------
// Authoring

export const draftInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(200),
  preheader: z.string().trim().max(200).optional(),
  senderId: z.uuid(),
  body: bodySnapshotSchema,
  segment: segmentSchema,
  throttlePerHour: z.number().int().min(1).max(5000).optional()
});
export type DraftInput = z.input<typeof draftInputSchema>;

type Ctx = TenantContextInput & { userId?: string };

export async function createBroadcastDraft(
  ctx: Ctx,
  input: DraftInput,
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  const parsed = draftInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new BroadcastError(
      'VALIDATION_FAILED',
      parsed.error.issues[0]?.message ?? 'Invalid input'
    );
  }
  const d = parsed.data;
  if (JSON.stringify(d.body).length > MAX_BODY_BYTES) {
    throw new BroadcastError('VALIDATION_FAILED', 'The email is too large.');
  }
  await requireModuleOrThrow(ctx, deps);
  return withTenant(
    ctx,
    async (tx) => {
      const [sender] = await tx
        .select({ id: emailSenders.id, stream: emailSenders.stream })
        .from(emailSenders)
        .where(eq(emailSenders.id, d.senderId))
        .limit(1);
      if (!sender || sender.stream !== 'marketing') {
        throw new BroadcastError('SENDER_NOT_VERIFIED', 'Pick a marketing sender.');
      }
      const [row] = await tx
        .insert(emailBroadcasts)
        .values({
          tenantId: ctx.tenantId,
          name: d.name,
          subject: d.subject,
          preheader: d.preheader ?? null,
          senderId: d.senderId,
          bodySnapshot: d.body,
          segment: d.segment,
          throttlePerHour: d.throttlePerHour ?? 500,
          createdBy: ctx.userId ?? null
        })
        .returning();
      return row;
    },
    { db: deps.db }
  );
}

async function requireModuleOrThrow(ctx: TenantContextInput, deps: BroadcastDeps): Promise<void> {
  try {
    await requireModule(ctx, 'email_marketing', { db: deps.db });
  } catch {
    throw new BroadcastError('MODULE_OFF', 'Email marketing is not on for your account.');
  }
}

/** The author's audience preview: exact count, five masked samples, and counts of who was left out. */
export async function previewSegment(
  ctx: TenantContextInput,
  segment: Segment,
  deps: BroadcastDeps = {}
) {
  const seg = segmentSchema.safeParse(segment);
  if (!seg.success) throw new BroadcastError('VALIDATION_FAILED', 'The audience is not valid.');
  await requireModuleOrThrow(ctx, deps);
  return withTenant(ctx, (tx) => previewSegmentIn(tx, seg.data), { db: deps.db });
}

type SenderInfo = {
  fromName: string;
  fromAddress: string;
  replyTo: string | null;
  businessAddress: string | null;
  verifiedAt: string | null;
  domainCreatedAt: string;
};

async function senderInfo(tx: Tx, senderId: string): Promise<SenderInfo | null> {
  const [r] = await tx
    .select({
      fromName: emailSenders.fromName,
      local: emailSenders.localPart,
      domain: emailSendingDomains.domain,
      status: emailSendingDomains.status,
      replyTo: emailSenders.replyTo,
      businessAddress: emailSenders.businessAddress,
      verifiedAt: emailSendingDomains.verifiedAt,
      domainCreatedAt: emailSendingDomains.createdAt
    })
    .from(emailSenders)
    .innerJoin(emailSendingDomains, eq(emailSendingDomains.id, emailSenders.domainId))
    .where(eq(emailSenders.id, senderId))
    .limit(1);
  if (!r || r.status !== 'verified') return null;
  return {
    fromName: r.fromName,
    fromAddress: `${r.local}@${r.domain}`,
    replyTo: r.replyTo,
    businessAddress: r.businessAddress,
    verifiedAt: r.verifiedAt,
    domainCreatedAt: r.domainCreatedAt
  };
}

async function tenantDailyCap(tx: Tx): Promise<number> {
  const [mod] = await tx
    .select({ config: tenantModules.config })
    .from(tenantModules)
    .where(eq(tenantModules.moduleKey, 'email_marketing'))
    .limit(1);
  return Number((mod?.config as { daily_cap?: unknown } | undefined)?.daily_cap) || 500;
}

export type BroadcastEstimate = {
  /** Most this broadcast can send in one day (throttle, warm-up, tenant cap, platform share). */
  perDay: number;
  /** Whole days after the start day that the last email goes out; 0 means the same day. */
  finishDelayDays: number;
  /** UTC date the last email is expected to go out, or null when nothing can go out a day. */
  finishesOn: string | null;
};

/** SPEC-6-02 section 3: the review step's estimate. A steady-rate upper bound; warm-up only grows. */
export function estimateFinish(
  count: number,
  i: { throttlePerHour: number; domainAgeDays: number; tenantDailyCap: number; start: Date },
  limits: BudgetLimits
): BroadcastEstimate {
  const perDay = broadcastDailyCapacity(i, limits);
  const delay = finishDelayDays(count, perDay);
  return {
    perDay,
    finishDelayDays: delay,
    finishesOn: Number.isFinite(delay)
      ? new Date(i.start.getTime() + delay * DAY_MS).toISOString().slice(0, 10)
      : null
  };
}

const domainAgeDays = (s: SenderInfo, now: Date) =>
  Math.floor((now.getTime() - new Date(s.verifiedAt ?? s.domainCreatedAt).getTime()) / DAY_MS) + 1;

function mergeValues(first: string, business: string, unsubscribeUrl: string) {
  return { first_name: first, business_name: business, unsubscribe_url: unsubscribeUrl };
}

/** SPEC-6-02: a test email to the signed-in user's own address. Stub provider unless live sending is on. */
export async function sendTestBroadcast(
  ctx: Ctx,
  id: string,
  toAddress: string,
  deps: BroadcastDeps = {}
): Promise<void> {
  const env = getEnv();
  const now = deps.now ?? new Date();
  if (!z.email().safeParse(toAddress).success) {
    throw new BroadcastError('VALIDATION_FAILED', 'Enter a valid email address.');
  }
  if (env.PROVIDER_MODE !== 'stub' && !env.OUTBOUND_ENABLED) {
    throw new BroadcastError('OUTBOUND_DISABLED', 'Sending is off in this environment.');
  }
  const provider = deps.provider ?? resolveEmailProvider();
  if (!provider) throw new BroadcastError('PRECONDITION', 'Email is not set up.');
  const prep = await withTenant(
    ctx,
    async (tx) => {
      const b = await load(tx, id);
      const s = await senderInfo(tx, b.senderId);
      const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      return { b, s, business: t?.name ?? 'Kynetic' };
    },
    { db: deps.db }
  );
  if (!prep.s) throw new BroadcastError('SENDER_NOT_VERIFIED', 'Verify your sending domain first.');
  const body = bodySnapshotSchema.parse(prep.b.bodySnapshot);
  const env2 = buildMarketingEnvelope({
    secret: env.EMAIL_UNSUB_SECRET,
    baseUrl: env.APP_BASE_URL,
    tenantId: ctx.tenantId,
    address: toAddress.toLowerCase(),
    broadcastId: id,
    businessName: prep.business,
    businessAddress: prep.s.businessAddress,
    now
  });
  const vals = mergeValues('there', prep.business, '');
  const r = renderBody(body, vals);
  await provider.send({
    tenantId: ctx.tenantId,
    to: toAddress,
    fromName: prep.s.fromName,
    fromAddress: prep.s.fromAddress,
    subject: `[Test] ${renderSubject(prep.b.subject, vals)}`,
    html: `${r.html}\n${env2.footerHtml}`,
    text: `${r.text}\n\n${env2.footerText}`,
    idempotencyKey: `${id}:test:${now.getTime()}`,
    headers: env2.headers
  });
  await withTenant(
    ctx,
    (tx) =>
      tx
        .update(emailBroadcasts)
        .set({ testSentAt: now.toISOString(), updatedAt: now.toISOString() })
        .where(eq(emailBroadcasts.id, id)),
    { db: deps.db }
  );
}

/** What stands between a draft and its schedule (SPEC-6-02-A7), with the live audience count. */
async function scheduleChecks(tx: Tx, b: Broadcast) {
  const blockers: string[] = [];
  const s = await senderInfo(tx, b.senderId);
  if (!s) blockers.push('domain_not_verified');
  else if (!s.businessAddress?.trim()) blockers.push('no_business_address');
  if (!getEnv().EMAIL_UNSUB_SECRET) blockers.push('unsubscribe_not_configured');
  if (!b.testSentAt) blockers.push('no_test_email');
  const body = bodySnapshotSchema.safeParse(b.bodySnapshot);
  if (!body.success) blockers.push('empty_body');
  else if (unknownMergeFields(body.data, b.subject).length) blockers.push('unknown_merge_field');
  const seg = segmentSchema.safeParse(b.segment);
  let count = 0;
  if (seg.success) count = (await resolveSegment(tx, seg.data)).contacts.length;
  if (count === 0) blockers.push('no_recipients');
  return { blockers, count, s };
}

/**
 * SPEC-6-02-A7: scheduling is refused with no verified domain, no business address, zero recipients,
 * no test send, an unknown merge field or no unsubscribe secret. `when: 'now'` starts at once.
 */
export async function scheduleBroadcast(
  ctx: Ctx,
  id: string,
  when: Date | 'now',
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  const now = deps.now ?? new Date();
  await requireModuleOrThrow(ctx, deps);
  if (when !== 'now' && when.getTime() < now.getTime() + 5 * 60_000) {
    throw new BroadcastError('VALIDATION_FAILED', 'Pick a time at least 5 minutes from now.');
  }
  const at = when === 'now' ? now : when;
  let lateBy = 0;
  const scheduled = await withTenant(
    ctx,
    async (tx) => {
      const b = await load(tx, id);
      if (
        b.status === 'scheduled' &&
        b.scheduledAt &&
        new Date(b.scheduledAt).getTime() === at.getTime()
      ) {
        return b; // idempotent on (id, scheduled_at)
      }
      if (b.status !== 'draft')
        throw new BroadcastError('CONFLICT', 'Only a draft can be scheduled.');
      const { blockers, count, s } = await scheduleChecks(tx, b);
      if (blockers.length) {
        throw new BroadcastError(
          'PRECONDITION',
          'This broadcast cannot be scheduled yet.',
          blockers
        );
      }
      const estimate = estimateFinish(
        count,
        {
          throttlePerHour: b.throttlePerHour,
          domainAgeDays: domainAgeDays(s!, at),
          tenantDailyCap: await tenantDailyCap(tx),
          start: at
        },
        limitsFromEnv()
      );
      lateBy = estimate.finishDelayDays;
      const row = await setStatus(
        tx,
        id,
        ['draft'],
        { status: 'scheduled', scheduledAt: at.toISOString(), segmentCountPreview: count },
        now
      );
      if (!row) throw new BroadcastError('CONFLICT', 'Only a draft can be scheduled.');
      await emitEvent(tx, {
        name: 'email.broadcast_scheduled',
        tenantId: ctx.tenantId,
        actor: { type: 'user', id: ctx.userId },
        payload: { broadcastId: id, tenantId: ctx.tenantId, count }
      });
      return row;
    },
    { db: deps.db }
  );
  // SPEC-6-02-A15: a broadcast that would finish more than 3 days after it starts tells Kynetic once a day.
  if (lateBy > 3) {
    await raiseUpgradeAlerts(['broadcast_finishes_late'], {
      now,
      limits: limitsFromEnv(),
      db: deps.db
    });
  }
  return scheduled;
}

// ---------------------------------------------------------------------------------------------
// Builder screens (SPEC-6-02 section 10)

/** The Broadcasts list: newest first, counts only. */
export async function listBroadcasts(
  ctx: TenantContextInput,
  deps: BroadcastDeps = {}
): Promise<BroadcastSummary[]> {
  await requireModuleOrThrow(ctx, deps);
  return withTenant(ctx, (tx) => listBroadcastsIn(tx, { limit: 100 }), { db: deps.db });
}

/** One broadcast, for the builder and the report. */
export async function getBroadcast(
  ctx: TenantContextInput,
  id: string,
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  if (!z.uuid().safeParse(id).success)
    throw new BroadcastError('NOT_FOUND', 'Broadcast not found.');
  await requireModuleOrThrow(ctx, deps);
  return withTenant(ctx, (tx) => load(tx, id), { db: deps.db });
}

/** This business's marketing senders, for the Content step's From picker. */
export async function listMarketingSenders(ctx: TenantContextInput, deps: BroadcastDeps = {}) {
  await requireModuleOrThrow(ctx, deps);
  return withTenant(
    ctx,
    (tx) =>
      tx
        .select({
          id: emailSenders.id,
          fromName: emailSenders.fromName,
          local: emailSenders.localPart,
          domain: emailSendingDomains.domain,
          status: emailSendingDomains.status
        })
        .from(emailSenders)
        .innerJoin(emailSendingDomains, eq(emailSendingDomains.id, emailSenders.domainId))
        .where(eq(emailSenders.stream, 'marketing'))
        .orderBy(asc(emailSenders.fromName)),
    { db: deps.db }
  );
}

/**
 * Change a draft. A change to who it goes from, its subject or its body clears the test send, so the
 * author has to send themselves a fresh test before scheduling (SPEC-6-02-A7 "no test email").
 */
export async function updateBroadcastDraft(
  ctx: Ctx,
  id: string,
  input: Partial<DraftInput>,
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  const parsed = draftInputSchema.partial().safeParse(input);
  if (!parsed.success) {
    throw new BroadcastError(
      'VALIDATION_FAILED',
      parsed.error.issues[0]?.message ?? 'Invalid input'
    );
  }
  const d = parsed.data;
  if (d.body && JSON.stringify(d.body).length > MAX_BODY_BYTES) {
    throw new BroadcastError('VALIDATION_FAILED', 'The email is too large.');
  }
  const now = deps.now ?? new Date();
  await requireModuleOrThrow(ctx, deps);
  return withTenant(
    ctx,
    async (tx) => {
      const cur = await load(tx, id);
      if (cur.status !== 'draft')
        throw new BroadcastError('CONFLICT', 'Only a draft can be changed.');
      if (d.senderId) {
        const [sender] = await tx
          .select({ stream: emailSenders.stream })
          .from(emailSenders)
          .where(eq(emailSenders.id, d.senderId))
          .limit(1);
        if (sender?.stream !== 'marketing') {
          throw new BroadcastError('SENDER_NOT_VERIFIED', 'Pick a marketing sender.');
        }
      }
      const contentChanged =
        (d.senderId !== undefined && d.senderId !== cur.senderId) ||
        (d.subject !== undefined && d.subject !== cur.subject) ||
        (d.preheader !== undefined && d.preheader !== (cur.preheader ?? '')) ||
        (d.body !== undefined && JSON.stringify(d.body) !== JSON.stringify(cur.bodySnapshot));
      const row = await setStatus(
        tx,
        id,
        ['draft'],
        {
          ...(d.name !== undefined ? { name: d.name } : {}),
          ...(d.subject !== undefined ? { subject: d.subject } : {}),
          ...(d.preheader !== undefined ? { preheader: d.preheader || null } : {}),
          ...(d.senderId !== undefined ? { senderId: d.senderId } : {}),
          ...(d.body !== undefined ? { bodySnapshot: d.body } : {}),
          ...(d.segment !== undefined ? { segment: d.segment } : {}),
          ...(d.throttlePerHour !== undefined ? { throttlePerHour: d.throttlePerHour } : {}),
          ...(contentChanged ? { testSentAt: null } : {})
        },
        now
      );
      if (!row) throw new BroadcastError('CONFLICT', 'Only a draft can be changed.');
      return row;
    },
    { db: deps.db }
  );
}

export type BroadcastReview = {
  count: number;
  sample: string[];
  excludedBy: { suppressed: number; noConsent: number };
  blockers: string[];
  from: string | null;
  footerPreview: string | null;
  testSentAt: string | null;
  estimate: BroadcastEstimate;
};

/** The Review step: who it reaches, who is left out (counts only), what blocks it, and when it ends. */
export async function reviewBroadcast(
  ctx: TenantContextInput,
  id: string,
  deps: BroadcastDeps = {}
): Promise<BroadcastReview> {
  const now = deps.now ?? new Date();
  await requireModuleOrThrow(ctx, deps);
  return withTenant(
    ctx,
    async (tx) => {
      const b = await load(tx, id);
      const { blockers, s } = await scheduleChecks(tx, b);
      const seg = segmentSchema.safeParse(b.segment);
      const preview = seg.success
        ? await previewSegmentIn(tx, seg.data)
        : { count: 0, sample: [], excludedBy: { suppressed: 0, noConsent: 0 } };
      const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const business = t?.name ?? 'Your business';
      return {
        count: preview.count,
        sample: preview.sample,
        excludedBy: preview.excludedBy,
        blockers,
        from: s ? `${s.fromName} <${s.fromAddress}>` : null,
        footerPreview: s?.businessAddress?.trim()
          ? `${business}, ${s.businessAddress.trim()}\nUnsubscribe: (a personal link for each person)`
          : null,
        testSentAt: b.testSentAt,
        estimate: estimateFinish(
          preview.count,
          {
            throttlePerHour: b.throttlePerHour,
            domainAgeDays: s ? domainAgeDays(s, now) : 1,
            tenantDailyCap: await tenantDailyCap(tx),
            start: now
          },
          limitsFromEnv()
        )
      };
    },
    { db: deps.db }
  );
}

export async function pauseBroadcast(
  ctx: Ctx,
  id: string,
  deps: BroadcastDeps & { reason?: string } = {}
): Promise<Broadcast> {
  const now = deps.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      const cur = await load(tx, id);
      if (cur.status === 'paused') return cur; // idempotent
      const row = await setStatus(
        tx,
        id,
        ['scheduled', 'sending'],
        { status: 'paused', pauseReason: deps.reason ?? 'manual' },
        now
      );
      if (!row) throw new BroadcastError('CONFLICT', 'This broadcast cannot be paused now.');
      await emitEvent(tx, {
        name: 'email.broadcast_paused',
        tenantId: ctx.tenantId,
        actor: ctx.userId ? { type: 'user', id: ctx.userId } : { type: 'system' },
        payload: { broadcastId: id, tenantId: ctx.tenantId, reason: row.pauseReason }
      });
      return row;
    },
    { db: deps.db }
  );
}

/** Back to `sending` (or `scheduled` if it never started). The caller enqueues the next batch. */
export async function resumeBroadcast(
  ctx: Ctx,
  id: string,
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  const now = deps.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      const cur = await load(tx, id);
      if (cur.status === 'sending' || cur.status === 'scheduled') return cur; // idempotent
      const row = await setStatus(
        tx,
        id,
        ['paused'],
        { status: cur.startedAt ? 'sending' : 'scheduled', pauseReason: null },
        now
      );
      if (!row) throw new BroadcastError('CONFLICT', 'Only a paused broadcast can be resumed.');
      return row;
    },
    { db: deps.db }
  );
}

export async function cancelBroadcast(
  ctx: Ctx,
  id: string,
  deps: BroadcastDeps = {}
): Promise<Broadcast> {
  const now = deps.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      const cur = await load(tx, id);
      if (cur.status === 'cancelled') return cur;
      const row = await setStatus(
        tx,
        id,
        ['draft', 'scheduled', 'sending', 'paused'],
        { status: 'cancelled', finishedAt: now.toISOString() },
        now
      );
      if (!row) throw new BroadcastError('CONFLICT', 'This broadcast cannot be cancelled now.');
      await tx
        .update(emailBroadcastRecipients)
        .set({ status: 'skipped', skipReason: 'cancelled' })
        .where(
          and(
            eq(emailBroadcastRecipients.broadcastId, id),
            eq(emailBroadcastRecipients.status, 'queued'),
            isNull(emailBroadcastRecipients.messageId)
          )
        );
      await refreshCounts(tx, id);
      return row;
    },
    { db: deps.db }
  );
}

// ---------------------------------------------------------------------------------------------
// Dispatch and send

export type DispatchResult = 'started' | 'noop' | 'flag_off' | 'empty';

/**
 * Job `email.broadcast.dispatch`. Resolves the segment NOW (not at schedule time), writes one recipient
 * row per contact, and moves the broadcast to `sending`. Both counts are logged on the started event.
 */
export async function dispatchBroadcast(
  ctx: TenantContextInput,
  id: string,
  deps: BroadcastDeps = {}
): Promise<DispatchResult> {
  if (!getEnv().EMAIL_BROADCASTS_ENABLED) return 'flag_off';
  const now = deps.now ?? new Date();
  return withTenant(
    ctx,
    async (tx) => {
      const b = await load(tx, id);
      if (b.status !== 'scheduled') return 'noop';
      if (b.scheduledAt && new Date(b.scheduledAt).getTime() > now.getTime()) return 'noop';
      const seg = segmentSchema.parse(b.segment);
      const { contacts: people } = await resolveSegment(tx, seg);
      for (let i = 0; i < people.length; i += 500) {
        await tx
          .insert(emailBroadcastRecipients)
          .values(
            people.slice(i, i + 500).map((p) => ({
              tenantId: ctx.tenantId,
              broadcastId: id,
              contactId: p.id,
              address: p.address
            }))
          )
          .onConflictDoNothing();
      }
      const row = await setStatus(
        tx,
        id,
        ['scheduled'],
        {
          status: people.length ? 'sending' : 'sent',
          startedAt: now.toISOString(),
          finishedAt: people.length ? null : now.toISOString()
        },
        now
      );
      if (!row) return 'noop';
      await refreshCounts(tx, id);
      await emitEvent(tx, {
        name: people.length ? 'email.broadcast_started' : 'email.broadcast_finished',
        tenantId: ctx.tenantId,
        actor: { type: 'system' },
        payload: {
          broadcastId: id,
          tenantId: ctx.tenantId,
          countAtSchedule: b.segmentCountPreview,
          countAtSend: people.length
        }
      });
      return people.length ? 'started' : 'empty';
    },
    { db: deps.db }
  );
}

export type BatchResult =
  | { outcome: 'inactive' | 'flag_off' }
  | { outcome: 'paused'; reason: string }
  | { outcome: 'failed' }
  | { outcome: 'finished'; sent: number; skipped: number }
  | { outcome: 'more'; sent: number; skipped: number; delaySec: number; waiting?: string }
  | { outcome: 'slow'; delaySec: number };

const PAUSE_DENIALS = new Set(['global_pause', 'tenant_kill', 'tenant_suspended', 'module_off']);

function secondsToNextUtcDay(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 1);
  return Math.max(60, Math.ceil((next - now.getTime()) / 1000));
}

/**
 * Job `email.broadcast.send_batch`. Sends up to the smallest of: the batch size, the broadcast's hourly
 * throttle, the tenant's daily cap and warm-up, and what the platform's Resend budget has left today.
 * Running the same batch twice sends each recipient once: a recipient is claimed with a compare-and-set
 * on its row, and the provider call carries the key `broadcastId:contactId`.
 */
export async function sendBatch(
  ctx: TenantContextInput,
  id: string,
  deps: BroadcastDeps & { gate?: OutboundGateOpts } = {}
): Promise<BatchResult> {
  const env = getEnv();
  if (!env.EMAIL_BROADCASTS_ENABLED) return { outcome: 'flag_off' };
  const now = deps.now ?? new Date();
  const db = deps.db;
  const pauseSelf = async (reason: string): Promise<BatchResult> => {
    await pauseBroadcast(ctx, id, { db, now, reason }).catch(() => null);
    return { outcome: 'paused', reason };
  };

  const head = await withTenant(
    ctx,
    async (tx) => {
      const b = await load(tx, id);
      if (b.status !== 'sending') return null;
      const s = await senderInfo(tx, b.senderId);
      const [t] = await tx.select({ name: tenants.name }).from(tenants).limit(1);
      const [mod] = await tx
        .select({ config: tenantModules.config })
        .from(tenantModules)
        .where(eq(tenantModules.moduleKey, 'email_marketing'))
        .limit(1);
      const day = now.toISOString().slice(0, 10);
      const [today] = await tx
        .select({ sent: emailStreamStats.sent })
        .from(emailStreamStats)
        .where(and(eq(emailStreamStats.stream, 'marketing'), eq(emailStreamStats.day, day)))
        .limit(1);
      const [hour] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(emailBroadcastRecipients)
        .where(
          and(
            eq(emailBroadcastRecipients.broadcastId, id),
            gt(emailBroadcastRecipients.sentAt, new Date(now.getTime() - 3_600_000).toISOString())
          )
        );
      return {
        b,
        s,
        business: t?.name ?? 'Kynetic',
        tenantCap: Number((mod?.config as { daily_cap?: unknown } | undefined)?.daily_cap) || 500,
        tenantSentToday: today?.sent ?? 0,
        sentLastHour: hour?.n ?? 0
      };
    },
    { db }
  );
  if (!head) return { outcome: 'inactive' };
  const { b, s } = head;
  if (!s || !(await checkSendingDomain(ctx, 'marketing')).ok)
    return pauseSelf('email_domain_not_verified');
  if (!s.businessAddress?.trim()) return pauseSelf('no_business_address');
  if (!env.EMAIL_UNSUB_SECRET) return pauseSelf('unsubscribe_not_configured');
  if (!(await checkStreamAllowed(ctx, 'marketing', { db })).ok) return pauseSelf('email_paused');

  const provider = deps.provider ?? resolveEmailProvider();
  if (!provider) return pauseSelf('email_not_set_up');

  const limits = limitsFromEnv();
  const usage = await platformUsageView({ db, now, limits });
  const platformLeft = marketingRemaining(
    {
      todayTotal: usage.today.total,
      monthTotal: usage.month.total
    },
    limits
  );
  const ageDays =
    Math.floor((now.getTime() - new Date(s.verifiedAt ?? s.domainCreatedAt).getTime()) / DAY_MS) +
    1;
  const dailyLeft = Math.max(0, warmupCap(ageDays, head.tenantCap) - head.tenantSentToday);
  const throttleLeft = Math.max(0, b.throttlePerHour - head.sentLastHour);
  const allowed = Math.min(
    BATCH_SIZE,
    throttleLeft,
    effectiveCap(dailyLeft, Infinity, platformLeft)
  );
  const waiting =
    allowed > 0
      ? undefined
      : throttleLeft === 0
        ? 'throttle'
        : platformLeft === 0
          ? 'platform_budget'
          : 'daily_cap';

  let sent = 0;
  let skipped = 0;
  let slowed = false;
  let failedTransient = false;
  let pausedReason: string | null = null;
  const body = bodySnapshotSchema.parse(b.bodySnapshot);

  let cursor = '00000000-0000-0000-0000-000000000000';
  try {
    let examined = 0;
    while (allowed > 0 && sent < allowed && examined < BATCH_SIZE * 5 && !pausedReason) {
      const [r] = await withTenant(
        ctx,
        (tx) =>
          tx
            .select()
            .from(emailBroadcastRecipients)
            .where(
              and(
                eq(emailBroadcastRecipients.broadcastId, id),
                eq(emailBroadcastRecipients.status, 'queued'),
                sql`${emailBroadcastRecipients.id} > ${cursor}`
              )
            )
            .orderBy(asc(emailBroadcastRecipients.id))
            .limit(1),
        { db }
      );
      if (!r) break;
      cursor = r.id;
      examined += 1;
      const res = await sendOne(ctx, b, s, head.business, body, r, provider, now, deps);
      if (res === 'sent') sent += 1;
      else if (res === 'skipped') skipped += 1;
      else if (res === 'raced') continue;
      else if (res === 'transient') {
        failedTransient = true;
        break;
      } else if (res.startsWith('pause:')) pausedReason = res.slice(6);
      else if (res === 'rate_limited') {
        slowed = true;
        break;
      }
    }
  } finally {
    if (sent > 0) {
      await recordPlatformSend('marketing', sent, { db, now });
      await recordStreamCounts(ctx, 'marketing', { sent }, { db, now });
    }
  }

  if (pausedReason) {
    await withTenant(ctx, (tx) => refreshCounts(tx, id), { db });
    return pauseSelf(pausedReason);
  }
  const outcome = await withTenant(
    ctx,
    async (tx) => {
      const counts = await refreshCounts(tx, id);
      if (failedTransient || slowed) {
        const [row] = await tx
          .update(emailBroadcasts)
          .set({ failedBatches: sql`${emailBroadcasts.failedBatches} + 1` })
          .where(eq(emailBroadcasts.id, id))
          .returning({ n: emailBroadcasts.failedBatches });
        if ((row?.n ?? 0) >= 3) {
          await setStatus(
            tx,
            id,
            ['sending'],
            { status: 'failed', finishedAt: now.toISOString() },
            now
          );
          await emitEvent(tx, {
            name: 'email.broadcast_failed',
            tenantId: ctx.tenantId,
            actor: { type: 'system' },
            payload: { broadcastId: id, tenantId: ctx.tenantId, counts }
          });
          return { outcome: 'failed' } as BatchResult;
        }
        return { outcome: 'slow', delaySec: slowed ? 3600 : 300 } as BatchResult;
      }
      const left = Number(counts.queued) || 0;
      if (left === 0) {
        await setStatus(
          tx,
          id,
          ['sending'],
          { status: 'sent', finishedAt: now.toISOString() },
          now
        );
        await emitEvent(tx, {
          name: 'email.broadcast_finished',
          tenantId: ctx.tenantId,
          actor: { type: 'system' },
          payload: { broadcastId: id, tenantId: ctx.tenantId, counts }
        });
        return { outcome: 'finished', sent, skipped } as BatchResult;
      }
      const delaySec =
        waiting === 'platform_budget' || waiting === 'daily_cap'
          ? secondsToNextUtcDay(now)
          : waiting === 'throttle'
            ? 300
            : Math.max(1, Math.ceil((3600 * Math.max(sent, 1)) / b.throttlePerHour));
      return { outcome: 'more', sent, skipped, delaySec, waiting } as BatchResult;
    },
    { db }
  );
  return outcome;
}

type OneResult = 'sent' | 'skipped' | 'raced' | 'transient' | 'rate_limited' | `pause:${string}`;

async function skip(
  ctx: TenantContextInput,
  r: typeof emailBroadcastRecipients.$inferSelect,
  reason: string,
  db?: Db
): Promise<'skipped'> {
  await withTenant(
    ctx,
    (tx) =>
      tx
        .update(emailBroadcastRecipients)
        .set({ status: 'skipped', skipReason: reason })
        .where(
          and(eq(emailBroadcastRecipients.id, r.id), eq(emailBroadcastRecipients.status, 'queued'))
        ),
    { db }
  );
  return 'skipped';
}

async function sendOne(
  ctx: TenantContextInput,
  b: Broadcast,
  s: SenderInfo,
  business: string,
  body: BodySnapshot,
  r: typeof emailBroadcastRecipients.$inferSelect,
  provider: EmailProvider,
  now: Date,
  deps: BroadcastDeps & { gate?: OutboundGateOpts }
): Promise<OneResult> {
  const db = deps.db;
  // 1. the outbound gate: kill switch, pause, module, consent. A deny is recorded with its reason.
  const decision = await checkOutbound(
    ctx,
    { contactId: r.contactId, channel: 'email', module: 'email_marketing', purpose: 'marketing' },
    now,
    { ...deps.gate, db }
  );
  if (!decision.allowed) {
    if (PAUSE_DENIALS.has(decision.reason)) return `pause:${decision.reason}`;
    return skip(ctx, r, decision.reason, db);
  }
  // 2. marketing suppression (unsubscribe, bounce, complaint)
  if (await isEmailSuppressed(ctx.tenantId, r.address, { db, stream: 'marketing' })) {
    return skip(ctx, r, 'email_suppressed', db);
  }
  // 3. claim the recipient and write the message row in one transaction
  const claim = await withTenant(
    ctx,
    async (tx) => {
      if (r.messageId) return { messageId: r.messageId, first: '' };
      const [c] = await tx
        .select({ first: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, r.contactId))
        .limit(1);
      const messageId = randomUUID();
      const [won] = await tx
        .update(emailBroadcastRecipients)
        .set({ messageId })
        .where(
          and(
            eq(emailBroadcastRecipients.id, r.id),
            eq(emailBroadcastRecipients.status, 'queued'),
            isNull(emailBroadcastRecipients.messageId)
          )
        )
        .returning({ id: emailBroadcastRecipients.id });
      if (!won) return null;
      await tx.insert(messages).values({
        id: messageId,
        tenantId: ctx.tenantId,
        contactId: r.contactId,
        broadcastId: b.id,
        channel: 'email',
        direction: 'outbound',
        actorType: 'system',
        fromAddress: s.fromAddress,
        toAddress: r.address,
        subject: b.subject,
        body: '',
        provider: 'resend',
        status: 'queued'
      });
      return { messageId, first: c?.first ?? '' };
    },
    { db }
  );
  if (!claim) return 'raced';
  const env = getEnv();
  const first = claim.first || (await firstName(ctx, r.contactId, db));
  const env2 = buildMarketingEnvelope({
    secret: env.EMAIL_UNSUB_SECRET,
    baseUrl: env.APP_BASE_URL,
    tenantId: ctx.tenantId,
    address: r.address,
    broadcastId: b.id,
    businessName: business,
    businessAddress: s.businessAddress,
    replyMailto: s.replyTo ?? undefined,
    now
  });
  const unsubUrl = env2.footerText.split('Unsubscribe: ')[1] ?? '';
  const vals = mergeValues(first || 'there', business, unsubUrl);
  const rendered = renderBody(body, vals);
  const subject = renderSubject(b.subject, vals);
  const text = `${rendered.text}\n\n${env2.footerText}`;
  try {
    const { providerId } = await provider.send({
      tenantId: ctx.tenantId,
      to: r.address,
      fromName: s.fromName,
      fromAddress: s.fromAddress,
      subject,
      html: `${rendered.html}\n${env2.footerHtml}`,
      text,
      idempotencyKey: `${b.id}:${r.contactId}`,
      headers: env2.headers,
      tags: [
        { name: 'broadcast_id', value: b.id },
        { name: 'stream', value: 'marketing' }
      ]
    });
    await withTenant(
      ctx,
      async (tx) => {
        await tx
          .update(messages)
          .set({
            status: 'sent',
            providerMessageId: providerId,
            sentAt: now.toISOString(),
            body: rendered.text
          })
          .where(eq(messages.id, claim.messageId));
        await tx
          .update(emailBroadcastRecipients)
          .set({ status: 'sent', sentAt: now.toISOString() })
          .where(
            and(
              eq(emailBroadcastRecipients.id, r.id),
              eq(emailBroadcastRecipients.status, 'queued')
            )
          );
        await recordActivity(tx, {
          contactId: r.contactId,
          type: 'email',
          refTable: 'messages',
          refId: claim.messageId,
          summary: `Email sent: ${subject}`,
          actor: { type: 'system' },
          occurredAt: now
        });
      },
      { db }
    );
    return 'sent';
  } catch (e) {
    if (!(e instanceof ProviderError)) throw e;
    if (e.kind === 'transient') {
      return e.code === 'http_429' ? 'rate_limited' : 'transient';
    }
    if (e.kind === 'config') return 'pause:email_not_set_up';
    await withTenant(
      ctx,
      async (tx) => {
        await tx
          .update(messages)
          .set({ status: 'failed', errorCode: e.code, errorMessage: e.message })
          .where(eq(messages.id, claim.messageId));
        await tx
          .update(emailBroadcastRecipients)
          .set({ status: 'failed', skipReason: e.code })
          .where(
            and(
              eq(emailBroadcastRecipients.id, r.id),
              eq(emailBroadcastRecipients.status, 'queued')
            )
          );
      },
      { db }
    );
    return 'skipped';
  }
}

async function firstName(ctx: TenantContextInput, contactId: string, db?: Db): Promise<string> {
  const [c] = await withTenant(
    ctx,
    (tx) =>
      tx
        .select({ f: contacts.firstName })
        .from(contacts)
        .where(eq(contacts.id, contactId))
        .limit(1),
    { db }
  );
  return c?.f ?? '';
}
