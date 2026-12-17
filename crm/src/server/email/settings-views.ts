import { and, asc, eq, gte, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import {
  emailSenders,
  emailSendingDomains,
  emailStreamState,
  emailStreamStats
} from '../db/schema';
import { withTenant, type TenantContextInput } from '../tenancy';
import { evaluateCounts, MIN_SENDS, WINDOW_DAYS, type StreamState } from './deliverability';
import type { EmailStream } from './suppression-rules';

// SPEC-6-01 section 10 and SPEC-6-06 section 10: what Settings > Email sending reads. Read-only, under
// the business's own RLS; nothing here calls the email provider.

export type DomainRecordView = { type: string; name: string; value: string; status?: string };

export type SendingDomainView = {
  id: string;
  stream: EmailStream;
  domain: string;
  status: 'pending' | 'verifying' | 'verified' | 'failed' | 'suspended';
  records: DomainRecordView[];
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  sender: {
    fromName: string;
    localPart: string;
    replyTo: string | null;
    businessAddress: string | null;
  } | null;
};

function toRecords(raw: unknown): DomainRecordView[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
    .map((r) => ({
      type: String(r.type ?? r.record ?? ''),
      name: String(r.name ?? ''),
      value: String(r.value ?? ''),
      status: typeof r.status === 'string' ? r.status : undefined
    }))
    .filter((r) => r.name && r.value);
}

/** Every domain the business has, newest state first per stream, with its default sender. */
export async function listSendingDomains(
  ctx: TenantContextInput,
  opts: { db?: Db } = {}
): Promise<SendingDomainView[]> {
  return withTenant(
    ctx,
    async (tx) => {
      const rows = await tx
        .select()
        .from(emailSendingDomains)
        .where(ne(emailSendingDomains.status, 'suspended'))
        .orderBy(asc(emailSendingDomains.stream), asc(emailSendingDomains.createdAt));
      const senders = await tx.select().from(emailSenders).where(eq(emailSenders.isDefault, true));
      return rows.map((r) => {
        const s = senders.find((x) => x.domainId === r.id);
        return {
          id: r.id,
          stream: r.stream as EmailStream,
          domain: r.domain,
          status: r.status as SendingDomainView['status'],
          records: toRecords(r.records),
          verifiedAt: r.verifiedAt,
          lastCheckedAt: r.lastCheckedAt,
          sender: s
            ? {
                fromName: s.fromName,
                localPart: s.localPart,
                replyTo: s.replyTo,
                businessAddress: s.businessAddress
              }
            : null
        };
      });
    },
    { db: opts.db }
  );
}

export type DeliverabilityView = {
  stream: EmailStream;
  state: StreamState;
  reason: string | null;
  windowDays: number;
  sent: number;
  hardBounced: number;
  complained: number;
  hardRate: number;
  complaintRate: number;
  /** False until the window holds MIN_SENDS sends: the card shows "Not enough sends yet". */
  enough: boolean;
};

/** SPEC-6-06 `getDeliverability`: the business's own rates and state for one stream. */
export async function getDeliverability(
  ctx: TenantContextInput,
  stream: EmailStream,
  opts: { db?: Db; now?: Date } = {}
): Promise<DeliverabilityView> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (WINDOW_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  return withTenant(
    ctx,
    async (tx) => {
      const [sum] = await tx
        .select({
          sent: sql<number>`coalesce(sum(${emailStreamStats.sent}), 0)::int`,
          hardBounced: sql<number>`coalesce(sum(${emailStreamStats.hardBounced}), 0)::int`,
          complained: sql<number>`coalesce(sum(${emailStreamStats.complained}), 0)::int`
        })
        .from(emailStreamStats)
        .where(and(eq(emailStreamStats.stream, stream), gte(emailStreamStats.day, since)));
      const [cur] = await tx
        .select({ state: emailStreamState.state, reason: emailStreamState.reason })
        .from(emailStreamState)
        .where(eq(emailStreamState.stream, stream))
        .limit(1);
      const counts = {
        sent: sum?.sent ?? 0,
        hardBounced: sum?.hardBounced ?? 0,
        complained: sum?.complained ?? 0
      };
      const ev = evaluateCounts(counts, { autopause: false });
      return {
        stream,
        state: (cur?.state ?? 'ok') as StreamState,
        reason: cur?.reason ?? null,
        windowDays: WINDOW_DAYS,
        ...counts,
        hardRate: ev.hardRate,
        complaintRate: ev.complaintRate,
        enough: counts.sent >= MIN_SENDS
      };
    },
    { db: opts.db }
  );
}
