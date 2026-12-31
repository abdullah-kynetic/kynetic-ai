import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { demoBuildJobs, demoClients, demoNotifications, demoViews } from '../db/schema';
import { AppError } from '../errors';
import { buildBrief } from './brief';
import type { BrandProfile } from './brand-pull';
import {
  MAX_BUILD_ATTEMPTS,
  PROBLEMS,
  DEMO_TTL_DAYS,
  type DemoStatus,
  type SystemKey
} from './constants';
import { buildCustomValues, customValuesSchema, slugify, type CustomValues } from './custom-values';
import { buildDemoOutputs, checkOutputs, demoOutputsSchema, type DemoOutputs } from './outputs';
import type { ProblemCard } from './problem-card';
import { exclusionReason } from './problem-card';
import { failureOutcome, isStaleRunning, limitOutcome } from './queue-policy';
import {
  defaultExpiry,
  deviceFromUserAgent,
  linkState,
  newShareToken,
  tokensMatch,
  type Device
} from './share';

export type DemoRow = typeof demoClients.$inferSelect;
export type JobRow = typeof demoBuildJobs.$inferSelect;

async function uniqueSlug(tx: Tx, base: string): Promise<string> {
  const rows = await tx
    .select({ slug: demoClients.slug })
    .from(demoClients)
    .where(sql`${demoClients.slug} like ${`${base}%`}`);
  const taken = new Set(rows.map((r) => r.slug));
  if (!taken.has(base)) return base;
  for (let i = 2; i < 200; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`;
  throw new AppError('CONFLICT', { message: 'Could not find a free slug.' });
}

export type CreateDemoInput = {
  card: ProblemCard;
  brand: BrandProfile;
  /** Logo bytes as a data address, when the logo could be downloaded. */
  logoDataUri?: string | null;
  businessName?: string;
  website?: string;
  metro?: string;
  ownerFirstName?: string;
  competitorName?: string;
  notes?: string;
  audit?: CustomValues['audit'];
  isSample?: boolean;
  placeholder?: boolean;
  createdBy?: string | null;
  /** Queue the build right away (default). False leaves it as a draft. */
  queue?: boolean;
  now?: Date;
};

/** Creates one demo client and, unless told not to, its build job. Refuses FL and OK businesses. */
export async function createDemo(tx: Tx, input: CreateDemoInput): Promise<DemoRow> {
  const card = input.card;
  const name = (input.businessName ?? card.name).trim();
  const website = (input.website ?? card.website).trim();
  const metro = (input.metro ?? card.metro).trim();
  const excluded = exclusionReason({ name, state: card.state });
  if (excluded) throw new AppError('VALIDATION_FAILED', { message: excluded });
  if (!name || !website || !metro)
    throw new AppError('VALIDATION_FAILED', {
      message: 'Business name, website and metro are required.'
    });
  const now = input.now ?? new Date();
  const slug = await uniqueSlug(tx, slugify(name));
  const values = buildCustomValues({
    slug,
    businessName: name,
    website,
    metro,
    brand: input.brand,
    card,
    ownerFirstName: input.ownerFirstName,
    competitorName: input.competitorName,
    audit: input.audit,
    isSample: input.isSample,
    placeholder: input.placeholder,
    today: now.toISOString().slice(0, 10)
  });
  if (input.logoDataUri) values.business.logo_data_uri = input.logoDataUri;
  const brief = buildBrief({ card, values, slug });
  const info = PROBLEMS[card.mainProblem];
  const [row] = await tx
    .insert(demoClients)
    .values({
      slug,
      shareToken: newShareToken(),
      businessName: name,
      websiteUrl: website,
      metro,
      customValues: values as unknown as Record<string, unknown>,
      mainProblem: card.mainProblem,
      secondProblem: card.secondProblem,
      systems: [info.system],
      status: input.queue === false ? 'draft' : 'queued',
      expiresAt: defaultExpiry(now, DEMO_TTL_DAYS).toISOString(),
      buildBrief: brief,
      isSample: input.isSample ?? false,
      problemCard: card as unknown as Record<string, unknown>,
      batchNumber: card.batch,
      scanRank: card.rank,
      notes: input.notes ?? null,
      createdBy: input.createdBy ?? null
    })
    .returning();
  if (input.queue !== false) await enqueueBuild(tx, row.id, now);
  return row;
}

export async function enqueueBuild(
  tx: Tx,
  demoId: string,
  now: Date = new Date()
): Promise<JobRow> {
  const [job] = await tx
    .insert(demoBuildJobs)
    .values({ demoId, status: 'queued', nextAttemptAt: now.toISOString() })
    .returning();
  return job;
}

export async function getDemo(tx: Tx, id: string): Promise<DemoRow | null> {
  const [row] = await tx.select().from(demoClients).where(eq(demoClients.id, id)).limit(1);
  return row ?? null;
}

export async function listDemos(
  tx: Tx,
  opts: { includeArchived?: boolean } = {}
): Promise<DemoRow[]> {
  const q = tx.select().from(demoClients);
  return opts.includeArchived
    ? q.orderBy(desc(demoClients.createdAt))
    : q.where(sql`${demoClients.status} <> 'archived'`).orderBy(desc(demoClients.createdAt));
}

/** Marks every demo past its end time as expired. Ready and failed demos both expire; the link then shows "ended". */
export async function expireDue(tx: Tx, now: Date = new Date()): Promise<number> {
  const rows = await tx
    .update(demoClients)
    .set({ status: 'expired', updatedAt: now.toISOString() })
    .where(
      and(
        lte(demoClients.expiresAt, now.toISOString()),
        inArray(demoClients.status, ['ready', 'draft', 'queued', 'failed', 'needs_brand_review'])
      )
    )
    .returning({ id: demoClients.id });
  return rows.length;
}

export type PublicLookup =
  | { kind: 'ok'; demo: DemoRow; outputs: DemoOutputs; values: CustomValues }
  | { kind: 'ended' }
  | { kind: 'not_found' };

/** Finds a demo by its share key parts. A wrong token and an unknown slug look the same. */
export async function lookupShare(
  tx: Tx,
  slug: string,
  token: string,
  now: Date = new Date()
): Promise<PublicLookup> {
  const [row] = await tx.select().from(demoClients).where(eq(demoClients.slug, slug)).limit(1);
  if (!row || !tokensMatch(row.shareToken, token)) return { kind: 'not_found' };
  if (linkState(row, now) !== 'live' || row.status === 'archived' || row.status === 'expired')
    return { kind: 'ended' };
  const outputs = demoOutputsSchema.safeParse(row.outputs);
  const values = customValuesSchema.safeParse(row.customValues);
  if (row.status !== 'ready' || !outputs.success || !values.success) return { kind: 'not_found' };
  return { kind: 'ok', demo: row, outputs: outputs.data, values: values.data };
}

export async function recordView(
  tx: Tx,
  demoId: string,
  module: string,
  userAgent: string | null
): Promise<void> {
  const device: Device = deviceFromUserAgent(userAgent);
  await tx.insert(demoViews).values({ demoId, module, device });
}

export async function viewSummary(tx: Tx, demoId: string) {
  const rows = await tx
    .select()
    .from(demoViews)
    .where(eq(demoViews.demoId, demoId))
    .orderBy(desc(demoViews.viewedAt))
    .limit(200);
  const byDevice: Record<string, number> = {};
  for (const r of rows) byDevice[r.device] = (byDevice[r.device] ?? 0) + 1;
  return {
    total: rows.length,
    lastViewedAt: rows[0]?.viewedAt ?? null,
    byDevice,
    recent: rows.slice(0, 20)
  };
}

export async function revokeDemo(tx: Tx, id: string, now: Date = new Date()): Promise<void> {
  await tx
    .update(demoClients)
    .set({ revokedAt: now.toISOString(), updatedAt: now.toISOString() })
    .where(eq(demoClients.id, id));
}
export async function unrevokeDemo(tx: Tx, id: string): Promise<void> {
  await tx
    .update(demoClients)
    .set({ revokedAt: null, updatedAt: new Date().toISOString() })
    .where(eq(demoClients.id, id));
}
/** Sets the end time (editable per demo). A demo that had expired comes back to ready when it has outputs. */
export async function setExpiry(tx: Tx, id: string, expiresAt: Date): Promise<void> {
  const demo = await getDemo(tx, id);
  if (!demo) throw new AppError('NOT_FOUND');
  const hasOutputs = demoOutputsSchema.safeParse(demo.outputs).success;
  await tx
    .update(demoClients)
    .set({
      expiresAt: expiresAt.toISOString(),
      status:
        demo.status === 'expired' && expiresAt.getTime() > Date.now()
          ? hasOutputs
            ? 'ready'
            : 'draft'
          : demo.status,
      updatedAt: new Date().toISOString()
    })
    .where(eq(demoClients.id, id));
}
export async function archiveDemo(tx: Tx, id: string): Promise<void> {
  await tx
    .update(demoClients)
    .set({ status: 'archived', updatedAt: new Date().toISOString() })
    .where(eq(demoClients.id, id));
}
export async function setLoomUrl(tx: Tx, id: string, url: string | null): Promise<void> {
  if (url && !/^https:\/\//i.test(url))
    throw new AppError('VALIDATION_FAILED', { message: 'The Loom link must start with https://' });
  await tx
    .update(demoClients)
    .set({ loomUrl: url, updatedAt: new Date().toISOString() })
    .where(eq(demoClients.id, id));
}

/** Manual brand override: name, colors and logo. Rebuilds the outputs from the fixed values and resumes a paused demo. */
export async function overrideBrand(
  tx: Tx,
  id: string,
  patch: { name?: string; primary?: string; accent?: string; logoDataUri?: string | null }
): Promise<void> {
  const demo = await getDemo(tx, id);
  if (!demo) throw new AppError('NOT_FOUND');
  const values = customValuesSchema.parse(demo.customValues);
  if (patch.name) values.business.name = patch.name.trim();
  if (patch.primary) values.business.colors.primary = patch.primary.toLowerCase();
  if (patch.accent) values.business.colors.accent = patch.accent.toLowerCase();
  if (patch.logoDataUri !== undefined) values.business.logo_data_uri = patch.logoDataUri;
  values.brand_sources.override = 'Set by hand in the admin page';
  customValuesSchema.parse(values);
  const card = demo.problemCard as unknown as ProblemCard;
  await tx
    .update(demoClients)
    .set({
      customValues: values as unknown as Record<string, unknown>,
      businessName: values.business.name,
      buildBrief: buildBrief({ card, values, slug: demo.slug }),
      updatedAt: new Date().toISOString()
    })
    .where(eq(demoClients.id, id));
  if (demo.status === 'needs_brand_review') await resumeAfterReview(tx, id);
}

/** After Abdullah fixes the values: the paused job is released and the demo goes back in the queue. */
export async function resumeAfterReview(tx: Tx, id: string): Promise<void> {
  await tx
    .update(demoBuildJobs)
    .set({ status: 'queued', nextAttemptAt: new Date().toISOString(), worker: null, error: null })
    .where(and(eq(demoBuildJobs.demoId, id), eq(demoBuildJobs.status, 'queued')));
  await tx
    .update(demoClients)
    .set({
      status: 'queued',
      brandConfidence: 'high',
      brandReason: 'Checked by hand',
      updatedAt: new Date().toISOString()
    })
    .where(eq(demoClients.id, id));
}

// ---- notifications (in-app only) ----

export async function addNotification(
  tx: Tx,
  n: {
    demoId: string | null;
    kind: 'demo_ready' | 'needs_brand_review' | 'build_failed';
    title: string;
    body?: string;
    link?: string;
  }
) {
  await tx.insert(demoNotifications).values({
    demoId: n.demoId,
    kind: n.kind,
    title: n.title,
    body: n.body ?? '',
    link: n.link ?? null
  });
}
export async function listNotifications(tx: Tx, opts: { unreadOnly?: boolean } = {}) {
  const q = tx.select().from(demoNotifications);
  return (opts.unreadOnly ? q.where(isNull(demoNotifications.readAt)) : q)
    .orderBy(desc(demoNotifications.createdAt))
    .limit(50);
}
export async function markNotificationsRead(tx: Tx) {
  await tx
    .update(demoNotifications)
    .set({ readAt: new Date().toISOString() })
    .where(isNull(demoNotifications.readAt));
}

// ---- the queue ----

export type Claimed = { job: JobRow; demo: DemoRow };

/**
 * Hands the worker the next job. One job runs at a time (the database enforces it). A running job
 * whose worker stopped reporting is reclaimed first: it counts as a failed attempt.
 */
export async function claimNext(
  tx: Tx,
  worker: string,
  now: Date = new Date()
): Promise<Claimed | null> {
  const running = await tx.select().from(demoBuildJobs).where(eq(demoBuildJobs.status, 'running'));
  for (const j of running) {
    if (isStaleRunning(j.heartbeatAt, j.startedAt, now))
      await failJob(tx, j.id, 'The worker stopped reporting (no heartbeat).', now);
  }
  const stillRunning = await tx
    .select({ id: demoBuildJobs.id })
    .from(demoBuildJobs)
    .where(eq(demoBuildJobs.status, 'running'))
    .limit(1);
  if (stillRunning.length) return null;
  const next = await tx.execute(sql`
    select id from demo_build_jobs
     where status in ('queued','waiting_for_reset') and next_attempt_at <= ${now.toISOString()}
       and demo_id in (select id from demo_clients where status in ('queued','checking_brand','building'))
     order by created_at asc
     for update skip locked
     limit 1`);
  const id = (next as unknown as { id: string }[])[0]?.id;
  if (!id) return null;
  const [job] = await tx
    .update(demoBuildJobs)
    .set({
      status: 'running',
      attempts: sql`${demoBuildJobs.attempts} + 1`,
      worker,
      startedAt: now.toISOString(),
      heartbeatAt: now.toISOString(),
      error: null
    })
    .where(eq(demoBuildJobs.id, id))
    .returning();
  const [demo] = await tx
    .update(demoClients)
    .set({ status: 'checking_brand', updatedAt: now.toISOString() })
    .where(eq(demoClients.id, job.demoId))
    .returning();
  return { job, demo };
}

export async function heartbeat(tx: Tx, jobId: string, now: Date = new Date()): Promise<boolean> {
  const rows = await tx
    .update(demoBuildJobs)
    .set({ heartbeatAt: now.toISOString() })
    .where(and(eq(demoBuildJobs.id, jobId), eq(demoBuildJobs.status, 'running')))
    .returning({ id: demoBuildJobs.id });
  return rows.length > 0;
}

async function runningJob(tx: Tx, jobId: string): Promise<JobRow> {
  const [job] = await tx
    .select()
    .from(demoBuildJobs)
    .where(and(eq(demoBuildJobs.id, jobId), eq(demoBuildJobs.status, 'running')))
    .limit(1);
  if (!job) throw new AppError('CONFLICT', { message: 'That job is not running.' });
  return job;
}

/** Records the brand check. Low confidence pauses the job and tells Abdullah. Otherwise the demo moves to building. */
export async function reportBrandCheck(
  tx: Tx,
  jobId: string,
  check: { confidence: 'high' | 'medium' | 'low' | 'not_checked'; reason: string }
): Promise<{ proceed: boolean }> {
  const job = await runningJob(tx, jobId);
  const demo = await getDemo(tx, job.demoId);
  if (!demo) throw new AppError('NOT_FOUND');
  const values = customValuesSchema.parse(demo.customValues);
  values.brand_check = { confidence: check.confidence, reason: check.reason };
  const base = {
    brandConfidence: check.confidence,
    brandReason: check.reason,
    customValues: values as unknown as Record<string, unknown>,
    updatedAt: new Date().toISOString()
  };
  if (check.confidence === 'low') {
    // Paused: the job goes back to queued with no start time, and does not use up an attempt.
    await tx
      .update(demoBuildJobs)
      .set({
        status: 'queued',
        attempts: Math.max(0, job.attempts - 1),
        nextAttemptAt: sql`'infinity'::timestamptz`,
        worker: null
      })
      .where(eq(demoBuildJobs.id, jobId));
    await tx
      .update(demoClients)
      .set({ ...base, status: 'needs_brand_review' })
      .where(eq(demoClients.id, demo.id));
    await addNotification(tx, {
      demoId: demo.id,
      kind: 'needs_brand_review',
      title: `Brand check needs a look: ${demo.businessName}`,
      body: check.reason,
      link: `/admin/demo-generator/${demo.id}`
    });
    return { proceed: false };
  }
  await tx
    .update(demoClients)
    .set({ ...base, status: 'building' })
    .where(eq(demoClients.id, demo.id));
  return { proceed: true };
}

/** Stores the finished outputs after the guardrail checks, marks the demo ready, and notifies Abdullah. */
export async function completeJob(
  tx: Tx,
  jobId: string,
  rawOutputs: unknown,
  log = ''
): Promise<DemoRow> {
  const job = await runningJob(tx, jobId);
  const demo = await getDemo(tx, job.demoId);
  if (!demo) throw new AppError('NOT_FOUND');
  const parsed = demoOutputsSchema.safeParse(rawOutputs);
  if (!parsed.success)
    throw new AppError('VALIDATION_FAILED', {
      message: 'The outputs do not match the expected shape.'
    });
  const values = customValuesSchema.parse(demo.customValues);
  const problems = checkOutputs(parsed.data, values.business.owner_first_name);
  if (problems.length)
    throw new AppError('VALIDATION_FAILED', {
      message: `The outputs failed the guardrails: ${problems.join(' ')}`
    });
  if (parsed.data.mainProblem !== demo.mainProblem)
    throw new AppError('VALIDATION_FAILED', {
      message: 'The outputs are for a different problem.'
    });
  const now = new Date();
  const [updated] = await tx
    .update(demoClients)
    .set({
      outputs: parsed.data as unknown as Record<string, unknown>,
      status: 'ready',
      buildLog: sql`left(${demoClients.buildLog} || ${log}, 200000)`,
      updatedAt: now.toISOString()
    })
    .where(eq(demoClients.id, demo.id))
    .returning();
  await tx
    .update(demoBuildJobs)
    .set({ status: 'done', endedAt: now.toISOString(), error: null })
    .where(eq(demoBuildJobs.id, jobId));
  await addNotification(tx, {
    demoId: demo.id,
    kind: 'demo_ready',
    title: `Demo ready: ${demo.businessName}`,
    body: `Share link: /demo/${demo.slug}-${demo.shareToken}\nAdmin page: /admin/demo-generator/${demo.id}\nLoom checklist:\n${parsed.data.loomChecklist.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
    link: `/admin/demo-generator/${demo.id}`
  });
  return updated;
}

/** A build failure: retry up to 3 attempts, then failed with a notification. */
export async function failJob(
  tx: Tx,
  jobId: string,
  error: string,
  now: Date = new Date()
): Promise<JobRow> {
  const [job] = await tx.select().from(demoBuildJobs).where(eq(demoBuildJobs.id, jobId)).limit(1);
  if (!job) throw new AppError('NOT_FOUND');
  const outcome = failureOutcome(job.attempts, now);
  const [updated] = await tx
    .update(demoBuildJobs)
    .set({
      status: outcome.status,
      nextAttemptAt: (outcome.nextAttemptAt ?? now).toISOString(),
      endedAt: outcome.status === 'failed' ? now.toISOString() : null,
      worker: null,
      error: error.slice(0, 3900)
    })
    .where(eq(demoBuildJobs.id, jobId))
    .returning();
  const demo = await getDemo(tx, job.demoId);
  if (demo) {
    await tx
      .update(demoClients)
      .set({
        status: outcome.status === 'failed' ? 'failed' : 'queued',
        buildLog: sql`left(${demoClients.buildLog} || ${`\nAttempt ${job.attempts} failed: ${error.slice(0, 500)}`}, 200000)`,
        updatedAt: now.toISOString()
      })
      .where(eq(demoClients.id, demo.id));
    if (outcome.status === 'failed')
      await addNotification(tx, {
        demoId: demo.id,
        kind: 'build_failed',
        title: `Demo build failed: ${demo.businessName}`,
        body: error.slice(0, 1000),
        link: `/admin/demo-generator/${demo.id}`
      });
  }
  return updated;
}

/** A usage limit. The attempt is not used up; the job waits for the reset (or 30 minutes). Never an API key. */
export async function reportLimit(
  tx: Tx,
  jobId: string,
  resetAt: string | null,
  now: Date = new Date()
): Promise<JobRow> {
  const job = await runningJob(tx, jobId);
  const outcome = limitOutcome(resetAt, now);
  const [updated] = await tx
    .update(demoBuildJobs)
    .set({
      status: outcome.status,
      attempts: Math.max(0, job.attempts - 1),
      nextAttemptAt: outcome.nextAttemptAt.toISOString(),
      worker: null,
      error: 'Claude usage limit reached'
    })
    .where(eq(demoBuildJobs.id, jobId))
    .returning();
  await tx
    .update(demoClients)
    .set({ status: 'queued', updatedAt: now.toISOString() })
    .where(eq(demoClients.id, job.demoId));
  return updated;
}

export async function listJobs(tx: Tx, demoId: string) {
  return tx
    .select()
    .from(demoBuildJobs)
    .where(eq(demoBuildJobs.demoId, demoId))
    .orderBy(asc(demoBuildJobs.createdAt));
}

/** Used by the admin page to run the deterministic build in place (no worker needed for a quick check). */
export function deterministicOutputs(
  demo: DemoRow,
  currentSiteScreenshot: string | null = null
): DemoOutputs {
  return buildDemoOutputs({
    card: demo.problemCard as unknown as ProblemCard,
    values: customValuesSchema.parse(demo.customValues),
    slug: demo.slug,
    currentSiteScreenshot
  });
}

export const MAX_ATTEMPTS = MAX_BUILD_ATTEMPTS;
export type { DemoStatus, SystemKey };

/**
 * Builds the outputs in place with the deterministic path (no worker, no claude -p) and marks the demo
 * ready. Any open job for the demo is closed. Used for a quick local build and as the fallback path.
 */
export async function buildNow(
  tx: Tx,
  demoId: string,
  currentSiteScreenshot: string | null = null
): Promise<DemoRow> {
  const demo = await getDemo(tx, demoId);
  if (!demo) throw new AppError('NOT_FOUND');
  const outputs = deterministicOutputs(demo, currentSiteScreenshot);
  const problems = checkOutputs(
    outputs,
    customValuesSchema.parse(demo.customValues).business.owner_first_name
  );
  if (problems.length)
    throw new AppError('VALIDATION_FAILED', {
      message: `The outputs failed the guardrails: ${problems.join(' ')}`
    });
  const now = new Date().toISOString();
  await tx
    .update(demoBuildJobs)
    .set({ status: 'done', endedAt: now, worker: null })
    .where(
      and(
        eq(demoBuildJobs.demoId, demoId),
        inArray(demoBuildJobs.status, ['queued', 'waiting_for_reset', 'running'])
      )
    );
  const [updated] = await tx
    .update(demoClients)
    .set({
      outputs: outputs as unknown as Record<string, unknown>,
      status: 'ready',
      buildLog: sql`left(${demoClients.buildLog} || ${'\nBuilt with the deterministic path (no claude -p).'}, 200000)`,
      updatedAt: now
    })
    .where(eq(demoClients.id, demoId))
    .returning();
  await addNotification(tx, {
    demoId,
    kind: 'demo_ready',
    title: `Demo ready: ${demo.businessName}`,
    body: `Share link: /demo/${demo.slug}-${demo.shareToken}\nAdmin page: /admin/demo-generator/${demo.id}\nLoom checklist:\n${outputs.loomChecklist.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
    link: `/admin/demo-generator/${demo.id}`
  });
  return updated;
}
