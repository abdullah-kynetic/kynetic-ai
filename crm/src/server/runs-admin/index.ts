import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { withPlatform, type PlatformContext } from '../tenancy';
import { parseInput } from '../validation';

// O-1 staff screens: runs across tenants through the SECURITY DEFINER functions of migration 1126.
// Read only. Payloads were redacted when written; retention may have removed them (payloadDroppedAt).

export const RUN_STATUSES = ['running', 'ok', 'failed', 'retrying', 'skipped'] as const;
export const RUNS_PAGE_SIZE = 50;

export const runsQuerySchema = z.object({
  status: z.enum(RUN_STATUSES).optional(),
  kind: z.string().trim().min(1).max(120).optional(),
  tenantId: z.uuid().optional(),
  /** Correlation id, run id or external ref. */
  search: z.string().trim().min(1).max(200).optional(),
  before: z.iso.datetime({ offset: true }).optional()
});
export type RunsQuery = z.infer<typeof runsQuerySchema>;

export type RunRow = {
  id: string;
  tenantId: string | null;
  tenantName: string;
  kind: string;
  source: string;
  status: (typeof RUN_STATUSES)[number];
  startedAt: string;
  endedAt: string | null;
  durationMs: number | null;
  correlationId: string;
  costCents: number;
  attempt: number;
  error: string | null;
};
export type RunsPage = { rows: RunRow[]; nextCursor: string | null };

const iso = (v: unknown) => new Date(String(v)).toISOString();

export async function listRuns(
  ctx: PlatformContext,
  raw: RunsQuery = {},
  opts: { db?: Db } = {}
): Promise<RunsPage> {
  const q = parseInput(runsQuerySchema, raw);
  const rows = (await withPlatform(
    ctx,
    (tx) =>
      tx.execute(
        sql`select * from admin_list_runs(${q.status ?? null}, ${q.kind ?? null}, ${q.tenantId ?? null}, ${q.search ?? null}, ${q.before ?? null}::timestamptz, ${RUNS_PAGE_SIZE + 1})`
      ),
    opts
  )) as unknown as Record<string, unknown>[];
  const page = rows.slice(0, RUNS_PAGE_SIZE).map((r): RunRow => ({
    id: String(r.id),
    tenantId: (r.tenant_id as string | null) ?? null,
    tenantName: String(r.tenant_name),
    kind: String(r.kind),
    source: String(r.source),
    status: r.status as RunRow['status'],
    startedAt: iso(r.started_at),
    endedAt: r.ended_at ? iso(r.ended_at) : null,
    durationMs: r.ended_at
      ? new Date(String(r.ended_at)).getTime() - new Date(String(r.started_at)).getTime()
      : null,
    correlationId: String(r.correlation_id),
    costCents: Number(r.cost_cents),
    attempt: Number(r.attempt),
    error: (r.error as string | null) ?? null
  }));
  const last = page[page.length - 1];
  return {
    rows: page,
    nextCursor: rows.length > RUNS_PAGE_SIZE && last ? last.startedAt : null
  };
}

export type RunStep = {
  id: string;
  seq: number;
  attempt: number;
  name: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  input: unknown;
  output: unknown;
  error: string | null;
  payloadDropped: boolean;
};
export type RunDetail = {
  run: RunRow;
  steps: RunStep[];
  links: { entityType: string; entityId: string; relation: string }[];
  children: { id: string; kind: string; status: string }[];
  siblings: { id: string; kind: string; status: string }[];
};

export async function getRun(
  ctx: PlatformContext,
  id: string,
  opts: { db?: Db } = {}
): Promise<RunDetail | null> {
  const runId = parseInput(z.uuid(), id);
  const [row] = (await withPlatform(
    ctx,
    (tx) => tx.execute(sql`select admin_get_run(${runId}) as detail`),
    opts
  )) as unknown as { detail: Record<string, any> | null }[];
  const d = row?.detail;
  if (!d) return null;
  const r = d.run;
  return {
    run: {
      id: r.id,
      tenantId: r.tenant_id ?? null,
      tenantName: r.tenant_name,
      kind: r.kind,
      source: r.source,
      status: r.status,
      startedAt: iso(r.started_at),
      endedAt: r.ended_at ? iso(r.ended_at) : null,
      durationMs: r.ended_at
        ? new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()
        : null,
      correlationId: r.correlation_id,
      costCents: r.cost_cents,
      attempt: r.attempt,
      error: r.error ?? null
    },
    steps: (d.steps as Record<string, any>[]).map((s) => ({
      id: s.id,
      seq: s.seq,
      attempt: s.attempt,
      name: s.name,
      status: s.status,
      startedAt: iso(s.started_at),
      endedAt: s.ended_at ? iso(s.ended_at) : null,
      input: s.input ?? null,
      output: s.output ?? null,
      error: s.error ?? null,
      payloadDropped: Boolean(s.payload_dropped_at)
    })),
    links: (d.links as Record<string, any>[]).map((l) => ({
      entityType: l.entity_type,
      entityId: l.entity_id,
      relation: l.relation
    })),
    children: d.children,
    siblings: d.siblings
  };
}
