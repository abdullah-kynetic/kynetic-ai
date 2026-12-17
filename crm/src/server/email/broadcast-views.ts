import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { emailBroadcasts } from '../db/schema';

// SPEC-6-02 sections 5 and 10: what the broadcast screens and the read-only service routes show.
// Counts and dates only: no recipient addresses, no body, no segment internals beyond the preview count.

export const BROADCAST_STATUSES = [
  'draft',
  'scheduled',
  'sending',
  'paused',
  'sent',
  'cancelled',
  'failed'
] as const;
export type BroadcastStatus = (typeof BROADCAST_STATUSES)[number];

export const broadcastListSchema = z
  .object({
    status: z.enum(BROADCAST_STATUSES).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();
export type BroadcastListInput = z.input<typeof broadcastListSchema>;

export type BroadcastCounts = {
  queued: number;
  sent: number;
  delivered: number;
  bounced: number;
  complained: number;
  skipped: number;
  failed: number;
  skippedByReason: Record<string, number>;
};

export type BroadcastSummary = {
  id: string;
  name: string;
  subject: string;
  status: BroadcastStatus;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  audienceAtSchedule: number | null;
  counts: BroadcastCounts;
  createdAt: string;
};

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function readCounts(raw: unknown): BroadcastCounts {
  const c = (raw ?? {}) as Record<string, unknown>;
  const reasons = (c.skipped_by_reason ?? {}) as Record<string, unknown>;
  return {
    queued: n(c.queued),
    sent: n(c.sent),
    delivered: n(c.delivered),
    bounced: n(c.bounced),
    complained: n(c.complained),
    skipped: n(c.skipped),
    failed: n(c.failed),
    skippedByReason: Object.fromEntries(Object.entries(reasons).map(([k, v]) => [k, n(v)]))
  };
}

type Row = typeof emailBroadcasts.$inferSelect;

function summary(r: Row): BroadcastSummary {
  return {
    id: r.id,
    name: r.name,
    subject: r.subject,
    status: r.status as BroadcastStatus,
    scheduledAt: r.scheduledAt,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    audienceAtSchedule: r.segmentCountPreview,
    counts: readCounts(r.counts),
    createdAt: r.createdAt
  };
}

/** The tenant's broadcasts, newest first. Runs inside the caller's tenant transaction (RLS). */
export async function listBroadcastsIn(
  tx: Tx,
  input: BroadcastListInput = {}
): Promise<BroadcastSummary[]> {
  const f = broadcastListSchema.parse(input);
  const rows = await tx
    .select()
    .from(emailBroadcasts)
    .where(f.status ? eq(emailBroadcasts.status, f.status) : undefined)
    .orderBy(desc(emailBroadcasts.createdAt), desc(emailBroadcasts.id))
    .limit(f.limit);
  return rows.map(summary);
}

/** One broadcast's report numbers, or null when this tenant has no such broadcast. */
export async function broadcastStatsIn(tx: Tx, id: string): Promise<BroadcastSummary | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const [r] = await tx.select().from(emailBroadcasts).where(eq(emailBroadcasts.id, id)).limit(1);
  return r ? summary(r) : null;
}
