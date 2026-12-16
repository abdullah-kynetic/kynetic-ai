import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { runLinks, runs, runSteps } from '../db/schema';
import { AppError, ValidationError } from '../errors';
import { redact, redactError } from '../runs/redact';
import type { ServiceContext } from '../service-auth/authenticate';

// SPEC-4-S1-04. n8n reports each execution into the portal Runs viewer. Steps are append-only and
// redacted before they are stored; status only moves forward. Client tokens with `runs:write` only.

export const MAX_REPORT_BYTES = 256 * 1024;
const MAX_STEP_BYTES = 16 * 1024;
export const N8N_KIND = 'n8n.execution';
const LINK_TYPES = ['contact', 'deal', 'appointment', 'message', 'task', 'call'] as const;

const iso = z.iso.datetime({ offset: true });
const stepSchema = z.strictObject({
  seq: z.number().int().min(1).max(100_000),
  name: z.string().min(1).max(120),
  status: z.enum(['ok', 'failed', 'skipped']),
  startedAt: iso,
  endedAt: iso.optional(),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  error: z.string().max(2000).optional(),
  attempt: z.number().int().min(1).max(20).optional()
});

export const openRunSchema = z.strictObject({
  recipe: z.string().min(1).max(64),
  externalRef: z.string().min(1).max(120),
  correlationId: z.uuid().optional()
});

export const reportSchema = z.strictObject({
  externalRef: z.string().min(1).max(120),
  recipe: z.string().min(1).max(64),
  settingsVersion: z.number().int().min(1),
  status: z.enum(['running', 'ok', 'failed', 'skipped']),
  startedAt: iso,
  endedAt: iso.optional(),
  steps: z.array(stepSchema).max(100),
  links: z
    .array(
      z.strictObject({
        entityType: z.enum(LINK_TYPES),
        entityId: z.uuid(),
        relation: z.enum(['caused', 'read', 'created', 'updated', 'blocked'])
      })
    )
    .max(50)
    .default([]),
  costCents: z.number().int().min(0).max(1_000_000).optional()
});
export type RunReportInput = z.output<typeof reportSchema>;

/** The stored external ref is namespaced by tenant, because the runs index is unique per kind and ref. */
const refOf = (svc: ServiceContext, external: string) => `${svc.tenantId}:${external}`;

/** Opens a run for an n8n execution that did not start from a portal event (schedule recipes). */
export async function openServiceRun(tx: Tx, svc: ServiceContext, body: unknown) {
  const parsed = openRunSchema.safeParse(body);
  if (!parsed.success) throw new ValidationError({ body: ['invalid'] });
  const { recipe, externalRef, correlationId } = parsed.data;
  const ref = refOf(svc, externalRef);
  const [row] = await tx
    .insert(runs)
    .values({
      tenantId: sql`app_tenant_id()` as unknown as string,
      kind: N8N_KIND,
      source: 'n8n',
      externalRef: ref,
      correlationId: correlationId ?? crypto.randomUUID(),
      recipeKey: recipe,
      clientSafe: false
    })
    .onConflictDoNothing()
    .returning({ id: runs.id, correlationId: runs.correlationId });
  if (row) return { runId: row.id, correlationId: row.correlationId, created: true };
  const [existing] = await tx
    .select({ id: runs.id, correlationId: runs.correlationId })
    .from(runs)
    .where(and(eq(runs.kind, N8N_KIND), eq(runs.externalRef, ref)))
    .limit(1);
  if (!existing) throw new AppError('NOT_FOUND');
  return { runId: existing.id, correlationId: existing.correlationId, created: false };
}

function sizeOf(v: unknown): number {
  return v === undefined ? 0 : Buffer.byteLength(JSON.stringify(v) ?? '');
}

export async function reportServiceRun(tx: Tx, svc: ServiceContext, runId: string, body: unknown) {
  if (!z.uuid().safeParse(runId).success) throw new AppError('NOT_FOUND');
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) {
    throw new ValidationError({
      body: parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}:${i.code}`)
    });
  }
  const r = parsed.data;
  for (const s of r.steps) {
    if (sizeOf(s.input) > MAX_STEP_BYTES || sizeOf(s.output) > MAX_STEP_BYTES) {
      throw new AppError('PAYLOAD_TOO_LARGE', { message: 'A step payload is over 16 KB.' });
    }
  }
  // The run must be this tenant's own n8n run (RLS also pins the tenant).
  const [run] = await tx
    .select({ id: runs.id, status: runs.status, tenantId: runs.tenantId })
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.kind, N8N_KIND)))
    .limit(1);
  if (!run || run.tenantId !== svc.tenantId) throw new AppError('NOT_FOUND');
  if (run.status !== 'running' && run.status !== r.status) {
    throw new AppError('CONFLICT', { message: 'The run already finished with another status.' });
  }

  const now = Date.now();
  // Clock skew: a timestamp more than 5 minutes off the server clock is clamped to server time.
  const clamp = (t: string | undefined) => {
    if (!t) return undefined;
    const ms = Date.parse(t);
    return Math.abs(ms - now) > 5 * 60_000
      ? new Date(now).toISOString()
      : new Date(ms).toISOString();
  };
  if (r.steps.length > 0) {
    await tx
      .insert(runSteps)
      .values(
        r.steps.map((s) => ({
          runId,
          tenantId: svc.tenantId,
          seq: s.seq,
          name: s.name,
          status: s.status,
          startedAt: clamp(s.startedAt)!,
          endedAt: clamp(s.endedAt) ?? null,
          attempt: s.attempt ?? 1,
          input: s.input === undefined ? null : (redact(s.input) as never),
          output: s.output === undefined ? null : (redact(s.output) as never),
          error: s.error ? redactError(new Error(s.error)) : null
        }))
      )
      // Append-only: a repeated seq is a no-op, never an overwrite.
      .onConflictDoNothing();
  }
  if (r.links.length > 0) {
    await tx
      .insert(runLinks)
      .values(r.links.map((l) => ({ runId, tenantId: svc.tenantId, ...l })))
      .onConflictDoNothing();
  }
  const failedStep = r.steps.find((s) => s.status === 'failed');
  const rows = await tx.execute<{ ok: boolean }>(sql`select service_run_report(
    ${runId}::uuid, ${r.status}, ${clamp(r.endedAt) ?? null}::timestamptz, ${r.costCents ?? 0},
    ${r.status === 'failed' && failedStep?.error ? redactError(new Error(failedStep.error)) : null},
    ${r.recipe}, ${r.settingsVersion}) as ok`);
  if (Array.from(rows)[0]?.ok !== true) throw new AppError('NOT_FOUND');
  return { runId, status: r.status, stepsAccepted: r.steps.length };
}
