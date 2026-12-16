import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Db } from '../db/client';
import { audit } from '../audit';
import { AppError, ValidationError } from '../errors';
import { describeBlock, type ComposeBlockReason } from '../messaging/block-reasons';
import { resolveKind } from '../runs/kinds';
import { withTenant, type TenantContextInput } from '../tenancy';
import { maskText } from './mask';

// SPEC-O2 History tab: one read-only feed that merges activities, audit entries, contact decisions,
// message errors and runs for a contact, message or call, newest first. Every source is read inside
// its own withTenant transaction, so RLS applies per table and one failing source cannot poison the
// others. The composer takes no tenant argument: the tenant is the one in the context.

export const HISTORY_PAGE_SIZE = 50;
export const HISTORY_SOURCES = ['activity', 'audit', 'decision', 'message', 'run'] as const;
export type HistorySource = (typeof HISTORY_SOURCES)[number];
export const HISTORY_FILTERS = ['all', 'blocked', 'changes', 'messages'] as const;
export type HistoryFilter = (typeof HISTORY_FILTERS)[number];

const uuid = z.string().uuid();
export const historyInputSchema = z.strictObject({
  entityType: z.enum(['contact', 'message', 'call']),
  entityId: uuid,
  filter: z.enum(HISTORY_FILTERS).default('all'),
  cursor: z.string().min(1).max(200).optional(),
  /** Owner only. Shows phone and email in full and writes an audit row. */
  unmask: z.boolean().default(false)
});
export type HistoryInput = z.input<typeof historyInputSchema>;

export type HistoryRow = {
  id: string;
  at: string;
  source: HistorySource;
  title: string;
  detail: string | null;
  actor: { kind: 'person' | 'alex' | 'automation' | 'system'; name: string | null };
  /** `blocked` rows are sends the gate refused; `sent` rows are sends that went out. */
  outcome: 'blocked' | 'sent' | 'failed' | null;
  reason: string | null;
  ruleVersion: string | null;
  runId: string | null;
};

export type HistoryPage = {
  rows: HistoryRow[];
  nextCursor: string | null;
  /** Sources that failed to load; the rest are still shown (SPEC-O2-A6). */
  failedSources: HistorySource[];
  runsOff: boolean;
  masked: boolean;
  staffView: boolean;
};

type Raw = Record<string, unknown>;
type Candidate = HistoryRow & { sortAt: string };
type Loader = (a: LoaderArgs) => Promise<Candidate[]>;
type LoaderArgs = {
  ctx: TenantContextInput;
  ids: string[];
  entityType: 'contact' | 'message' | 'call';
  before: string | null;
  limit: number;
  db?: Db;
};

const STAFF = new Set(['admin', 'va']);
/** Rule version recorded when the gate row carries none. */
export const RULE_VERSION_FALLBACK = 'unversioned';

const rows = (r: unknown) => Array.from(r as Raw[]);
const iso = (v: unknown) => String(v);

function actorOf(type: unknown, name: unknown): HistoryRow['actor'] {
  const t = String(type);
  const kind = t === 'user' ? 'person' : t === 'alex' || t === 'automation' ? t : 'system';
  return { kind, name: typeof name === 'string' ? name : null };
}

const COMPARE = (a: Candidate, b: Candidate) =>
  a.sortAt < b.sortAt
    ? 1
    : a.sortAt > b.sortAt
      ? -1
      : a.source !== b.source
        ? a.source < b.source
          ? -1
          : 1
        : a.id < b.id
          ? 1
          : a.id > b.id
            ? -1
            : 0;

const encodeCursor = (r: Candidate) => `${r.sortAt}|${r.source}|${r.id}`;
function decodeCursor(raw: string): { at: string; source: string; id: string } {
  const [at, source, id] = raw.split('|');
  if (!at || !source || !id || Number.isNaN(Date.parse(at)) || !uuid.safeParse(id).success)
    throw new ValidationError({ cursor: ['invalid'] });
  return { at, source, id };
}

const TS = (col: string) =>
  sql.raw(`to_char(${col} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`);

// ---------- loaders ----------

const activityLoader: Loader = async ({ ctx, ids, entityType, before, limit, db }) =>
  withTenant(
    ctx,
    async (tx) => {
      const scope =
        entityType === 'contact'
          ? sql`a.contact_id = any(${sql.raw(`array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[]`)})`
          : sql`a.ref_table = ${entityType === 'message' ? 'messages' : 'calls'} and a.ref_id = ${ids[0]}::uuid`;
      const res = rows(
        await tx.execute(sql`
          select a.id, ${TS('a.occurred_at')} as at, a.type, a.summary, a.actor_type, a.meta, u.name as actor_name
          from activities a left join users u on u.id = a.actor_id and a.actor_type = 'user'
          where ${scope} and (${before}::timestamptz is null or a.occurred_at <= ${before}::timestamptz)
          order by a.occurred_at desc, a.id desc limit ${limit}`)
      );
      return res.map((r): Candidate => {
        const meta = (r.meta ?? {}) as Raw;
        const blocked = meta.allowed === false && typeof meta.reason === 'string';
        const channel = meta.channel === 'email' ? 'email' : 'sms';
        const base = {
          id: String(r.id),
          sortAt: iso(r.at),
          at: iso(r.at),
          source: 'activity' as const,
          actor: actorOf(r.actor_type, r.actor_name),
          runId: typeof meta.runId === 'string' ? meta.runId : null
        };
        if (blocked) {
          return {
            ...base,
            title: `${channel === 'email' ? 'Email' : 'Text'} not sent`,
            detail: describeBlock(meta.reason as ComposeBlockReason, channel),
            outcome: 'blocked',
            reason: String(meta.reason),
            ruleVersion:
              typeof meta.ruleVersion === 'string' ? meta.ruleVersion : RULE_VERSION_FALLBACK,
            // kept for dedupe against the decision ledger
            ...({ eventId: meta.eventId } as object)
          };
        }
        return {
          ...base,
          title: String(r.summary),
          detail: null,
          outcome: r.type === 'sms' || r.type === 'email' ? 'sent' : null,
          reason: null,
          ruleVersion: null,
          ...({ type: r.type, eventId: meta.eventId } as object)
        };
      });
    },
    { db }
  );

const auditLoader: Loader = async ({ ctx, ids, entityType, before, limit, db }) => {
  if (!STAFF.has(String(ctx.role))) return [];
  return withTenant(
    ctx,
    async (tx) => {
      const res = rows(
        await tx.execute(sql`
          select a.id, ${TS('a.created_at')} as at, a.action, a.entity, a.before, a.after, u.name as actor_name
          from audit_entity_history(${entityType}, ${sql.raw(`array[${ids.map((i) => `'${i}'`).join(',')}]::text[]`)}, ${before}::timestamptz, ${limit}::integer) a
          left join users u on u.id = a.actor_user_id`)
      );
      return res.map((r): Candidate => ({
        id: String(r.id),
        sortAt: iso(r.at),
        at: iso(r.at),
        source: 'audit',
        title: `Changed: ${String(r.action).replace(/[._]/g, ' ')}`,
        detail: null,
        actor: actorOf('user', r.actor_name),
        outcome: null,
        reason: null,
        ruleVersion: null,
        runId: null
      }));
    },
    { db }
  );
};

const decisionLoader: Loader = async ({ ctx, ids, entityType, before, limit, db }) => {
  if (entityType !== 'contact') return [];
  return withTenant(
    ctx,
    async (tx) => {
      const res = rows(
        await tx.execute(sql`
          select d.id, ${TS('d.created_at')} as at, d.event_id, d.payload
          from contact_decisions d
          where d.contact_id = any(${sql.raw(`array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[]`)})
            and (${before}::timestamptz is null or d.created_at <= ${before}::timestamptz)
          order by d.created_at desc, d.id desc limit ${limit}`)
      );
      return res.map((r): Candidate => {
        const p = (r.payload ?? {}) as Raw;
        const channel =
          p.channel === 'email' ? 'email' : p.channel === 'phone_call' ? 'phone' : 'text';
        const allow = p.decision === 'allow';
        return {
          id: String(r.id),
          sortAt: iso(r.at),
          at: iso(r.at),
          source: 'decision',
          title: allow
            ? `Allowed to contact by ${channel}`
            : `Not allowed to contact by ${channel}`,
          detail: null,
          actor: { kind: 'system', name: null },
          outcome: allow ? null : 'blocked',
          reason: typeof p.reasonCode === 'string' ? p.reasonCode : null,
          ruleVersion: typeof p.ruleVersion === 'string' ? p.ruleVersion : null,
          runId: null,
          ...({ eventId: r.event_id } as object)
        };
      });
    },
    { db }
  );
};

const messageLoader: Loader = async ({ ctx, ids, entityType, before, limit, db }) => {
  if (entityType === 'call') return [];
  return withTenant(
    ctx,
    async (tx) => {
      const scope =
        entityType === 'contact'
          ? sql`m.contact_id = any(${sql.raw(`array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[]`)}) and m.status in ('failed','blocked','undelivered')`
          : sql`m.id = ${ids[0]}::uuid`;
      const res = rows(
        await tx.execute(sql`
          select m.id, ${TS('m.created_at')} as at, m.channel, m.direction, m.status, m.error_code, m.error_message
          from messages m
          where ${scope} and (${before}::timestamptz is null or m.created_at <= ${before}::timestamptz)
          order by m.created_at desc, m.id desc limit ${limit}`)
      );
      return res.map((r): Candidate => {
        const channel = r.channel === 'email' ? 'Email' : 'Text';
        const bad = ['failed', 'blocked', 'undelivered'].includes(String(r.status));
        return {
          id: String(r.id),
          sortAt: iso(r.at),
          at: iso(r.at),
          source: 'message',
          title: bad ? `${channel} not delivered` : `${channel} ${String(r.status)}`,
          detail: bad ? (typeof r.error_message === 'string' ? r.error_message : null) : null,
          actor: { kind: 'system', name: null },
          outcome: bad ? 'failed' : r.direction === 'outbound' ? 'sent' : null,
          reason: typeof r.error_code === 'string' ? r.error_code : null,
          ruleVersion: null,
          runId: null
        };
      });
    },
    { db }
  );
};

const runLoader: Loader = async ({ ctx, ids, entityType, before, limit, db }) => {
  if (process.env.RUN_RECORDER_ENABLED === 'false' || ctx.role === 'staff') return [];
  const etype = entityType;
  return withTenant(
    ctx,
    async (tx) => {
      const idArr = sql.raw(`array[${ids.map((i) => `'${i}'`).join(',')}]::uuid[]`);
      const res = rows(
        await tx.execute(sql`
          select r.id, ${TS('r.started_at')} as at, r.kind, r.status, r.error, r.cost_cents
          from runs r
          where (r.id in (select l.run_id from run_links l where l.entity_type = ${etype} and l.entity_id = any(${idArr}))
                 or (r.entity_type = ${etype} and r.entity_id = any(${idArr})))
            and (${before}::timestamptz is null or r.started_at <= ${before}::timestamptz)
          order by r.started_at desc, r.id desc limit ${limit}`)
      );
      return res.map((r): Candidate => {
        const def = resolveKind(String(r.kind));
        const failed = r.status === 'failed';
        return {
          id: String(r.id),
          sortAt: iso(r.at),
          at: iso(r.at),
          source: 'run',
          title: def?.label ?? String(r.kind),
          detail: failed
            ? typeof r.error === 'string'
              ? r.error
              : 'Failed'
            : `Status: ${String(r.status)}`,
          actor: { kind: 'system', name: null },
          outcome: failed ? 'failed' : null,
          reason: null,
          ruleVersion: null,
          runId: String(r.id)
        };
      });
    },
    { db }
  );
};

export const DEFAULT_LOADERS: Record<HistorySource, Loader> = {
  activity: activityLoader,
  audit: auditLoader,
  decision: decisionLoader,
  message: messageLoader,
  run: runLoader
};

// ---------- composer ----------

async function resolveIds(
  ctx: TenantContextInput,
  entityType: string,
  entityId: string,
  db?: Db
): Promise<string[]> {
  if (entityType !== 'contact') return [entityId];
  // The surviving contact's history also includes every contact merged into it (SPEC-O2-A7).
  return withTenant(
    ctx,
    async (tx) => {
      const res = rows(
        await tx.execute(
          sql`select id from contacts where id = ${entityId}::uuid or merged_into_id = ${entityId}::uuid`
        )
      );
      return res.length ? res.map((r) => String(r.id)) : [entityId];
    },
    { db }
  );
}

function matchesFilter(r: Candidate, filter: HistoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'blocked') return r.outcome === 'blocked';
  if (filter === 'changes')
    return (
      r.source === 'audit' ||
      ['stage_change', 'note', 'task', 'import', 'appointment'].includes(
        String((r as unknown as Raw).type)
      )
    );
  return (
    r.source === 'message' ||
    ['sms', 'email', 'call'].includes(String((r as unknown as Raw).type)) ||
    r.outcome === 'sent' ||
    r.outcome === 'blocked'
  );
}

export type HistoryOpts = { db?: Db; loaders?: Partial<Record<HistorySource, Loader>> };

export async function getHistory(
  ctx: TenantContextInput,
  rawInput: HistoryInput,
  opts: HistoryOpts = {}
): Promise<HistoryPage> {
  const input = historyInputSchema.parse(rawInput);
  const role = String(ctx.role);
  const staffView = STAFF.has(role);
  if (input.unmask && role !== 'admin') throw new AppError('FORBIDDEN');
  const masked = staffView && !input.unmask;
  const cursor = input.cursor ? decodeCursor(input.cursor) : null;
  const loaders = { ...DEFAULT_LOADERS, ...opts.loaders };
  const ids = await resolveIds(ctx, input.entityType, input.entityId, opts.db);

  const failed = new Set<HistorySource>();
  let candidates: Candidate[] = [];
  const exhausted = new Set<HistorySource>();
  let before: string | null = cursor?.at ?? null;
  let result: Candidate[] = [];
  let hasMore = false;

  // Pull until a full page of matching rows is in hand or every source is drained (bounded).
  for (let round = 0; round < 6; round++) {
    const batch = await Promise.all(
      HISTORY_SOURCES.filter((s) => !exhausted.has(s) && !failed.has(s)).map(async (s) => {
        try {
          const got = await loaders[s]({
            ctx,
            ids,
            entityType: input.entityType,
            before,
            limit: HISTORY_PAGE_SIZE + 1,
            db: opts.db
          });
          if (got.length < HISTORY_PAGE_SIZE + 1) exhausted.add(s);
          return got;
        } catch {
          failed.add(s);
          return [] as Candidate[];
        }
      })
    );
    const seen = new Set(candidates.map((c) => `${c.source}|${c.id}`));
    for (const c of batch.flat()) if (!seen.has(`${c.source}|${c.id}`)) candidates.push(c);
    candidates = dedupeDecisions(candidates).sort(COMPARE);
    const after = cursor
      ? candidates.filter(
          (c) =>
            COMPARE(c, {
              ...c,
              sortAt: cursor.at,
              source: cursor.source as HistorySource,
              id: cursor.id
            }) > 0
        )
      : candidates;
    const filtered = after.filter((c) => matchesFilter(c, input.filter));
    // Rows are only final when no un-drained source could still hold something newer.
    const safeBoundary = HISTORY_SOURCES.filter((s) => !exhausted.has(s) && !failed.has(s)).length
      ? minOldest(candidates, batch)
      : null;
    const settled = safeBoundary ? filtered.filter((c) => c.sortAt >= safeBoundary) : filtered;
    result = settled.slice(0, HISTORY_PAGE_SIZE);
    hasMore =
      settled.length > HISTORY_PAGE_SIZE ||
      (safeBoundary !== null && filtered.length > settled.length);
    if (
      settled.length > HISTORY_PAGE_SIZE ||
      exhausted.size + failed.size >= HISTORY_SOURCES.length
    )
      break;
    // Widen: next round asks each live source for rows older than what it has already given.
    before = safeBoundary ?? before;
    if (!safeBoundary) break;
  }

  const final = result.slice(0, HISTORY_PAGE_SIZE);
  const out = final.map((c): HistoryRow => {
    const { sortAt: _s, ...row } = c;
    return finish(row as HistoryRow, { masked, staffView });
  });
  const more = hasMore || result.length > HISTORY_PAGE_SIZE;
  const last = final[final.length - 1];

  if (input.unmask) {
    await withTenant(
      ctx,
      (tx) =>
        audit(tx, {
          action: 'history.unmask',
          entity: input.entityType,
          entityId: input.entityId
        }),
      { db: opts.db }
    );
  }

  return {
    rows: out,
    nextCursor: more && last ? encodeCursor(last) : null,
    failedSources: [...failed],
    runsOff: process.env.RUN_RECORDER_ENABLED === 'false',
    masked,
    staffView
  };
}

/** The oldest timestamp every still-live source has covered, so rows newer than it are final. */
function minOldest(all: Candidate[], batch: Candidate[][]): string | null {
  let boundary = null as string | null;
  for (const b of batch) {
    if (b.length < HISTORY_PAGE_SIZE + 1) continue;
    const oldest = b.reduce((m, c) => (c.sortAt < m ? c.sortAt : m), b[0]!.sortAt);
    boundary = boundary === null || oldest > boundary ? oldest : boundary;
  }
  void all;
  return boundary;
}

/** An activity and a ledger decision for one event become one row, keeping the decision's rule. */
function dedupeDecisions(list: Candidate[]): Candidate[] {
  const decisionByEvent = new Map<string, Candidate>();
  for (const c of list)
    if (c.source === 'decision') {
      const e = (c as unknown as Raw).eventId;
      if (typeof e === 'string') decisionByEvent.set(e, c);
    }
  if (!decisionByEvent.size) return list;
  const drop = new Set<Candidate>();
  return list
    .map((c) => {
      const e = (c as unknown as Raw).eventId;
      if (c.source === 'activity' && typeof e === 'string' && decisionByEvent.has(e)) {
        const d = decisionByEvent.get(e)!;
        drop.add(d);
        return { ...c, reason: c.reason ?? d.reason, ruleVersion: d.ruleVersion ?? c.ruleVersion };
      }
      return c;
    })
    .filter((c) => !drop.has(c));
}

function finish(row: HistoryRow, v: { masked: boolean; staffView: boolean }): HistoryRow {
  let { title, detail } = row;
  // Staff see the raw rule and version; clients get plain words only.
  if (row.outcome === 'blocked' && v.staffView && row.reason) {
    detail = `Rule ${row.reason}, version ${row.ruleVersion ?? RULE_VERSION_FALLBACK}`;
  }
  const out: HistoryRow = { ...row, title, detail };
  if (!v.staffView) {
    out.reason = null;
    out.ruleVersion = null;
  }
  if (v.masked) {
    out.title = maskText(out.title);
    out.detail = out.detail ? maskText(out.detail) : null;
  }
  return out;
}
