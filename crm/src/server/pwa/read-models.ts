import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../db/client';
import { withTenant, type TenantContextInput } from '../tenancy';
import { anyModuleSatisfied, loadEnabledModules, MESSAGING_MODULES } from '../modules';
import {
  lastFour,
  shortName,
  MAX_CONVERSATIONS,
  MAX_MESSAGES_PER_CONVERSATION,
  type ConversationsPayload,
  type TodayPayload,
  type VisitSummary
} from '../../lib/pwa/offline';

// SPEC-6-07 section 5 read models. Both are minimised for a phone: a first name and last initial, the
// last four digits of the phone, and a short message tail. Tenant isolation is row level security.

const ADDRESS_KEYS = ['line1', 'street', 'address', 'line2', 'city', 'state', 'postal_code', 'zip'];

/** A one line address from the loose jsonb shape appointments carry. */
export function formatAddress(address: unknown): string {
  if (!address || typeof address !== 'object') return '';
  const a = address as Record<string, unknown>;
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const key of ADDRESS_KEYS) {
    const v = a[key];
    if (typeof v === 'string' && v.trim() && !seen.has(v.trim())) {
      seen.add(v.trim());
      parts.push(v.trim());
    }
  }
  return parts.join(', ');
}

type Opts = { db?: Db; tx?: Tx };
const run = <T>(ctx: TenantContextInput, opts: Opts, fn: (tx: Tx) => Promise<T>) =>
  opts.tx ? fn(opts.tx) : withTenant(ctx, fn, { db: opts.db });

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The visits a person may see on a given day in the tenant's timezone (default today). Owners see every
 * visit; staff see only visits whose calendar belongs to them.
 */
export async function getVisitsForDay(
  ctx: TenantContextInput,
  date: string | undefined,
  opts: Opts = {}
): Promise<TodayPayload> {
  if (date !== undefined && !ISO_DATE.test(date)) throw new Error('date must be YYYY-MM-DD');
  const staffOnly = ctx.role === 'staff';
  return run(ctx, opts, async (tx) => {
    const rows = (await tx.execute(sql`
      WITH t AS (
        SELECT timezone AS tz,
               coalesce(${date ?? null}::date, (now() AT TIME ZONE timezone)::date) AS day
        FROM tenants WHERE id = app_tenant_id()
      )
      SELECT t.tz, t.day::text AS day, a.id, a.starts_at, a.ends_at, a.status, a.address, a.contact_id,
        c.first_name, c.last_name, c.primary_phone_e164, s.name AS service_name
      FROM t
      LEFT JOIN appointments a ON a.status <> 'cancelled'
        AND a.starts_at >= (t.day::timestamp AT TIME ZONE t.tz)
        AND a.starts_at < ((t.day + 1)::timestamp AT TIME ZONE t.tz)
      LEFT JOIN resources r ON r.id = a.resource_id
      LEFT JOIN contacts c ON c.id = a.contact_id
      LEFT JOIN services s ON s.id = a.service_id
      WHERE a.id IS NULL OR ${staffOnly ? sql`r.user_id = ${ctx.userId ?? null}` : sql`true`}
      ORDER BY a.starts_at ASC NULLS LAST`)) as unknown as Record<string, unknown>[];
    const first = rows[0];
    const visits: VisitSummary[] = rows
      .filter((r) => r.id)
      .map((r) => ({
        id: String(r.id),
        startsAt: new Date(String(r.starts_at)).toISOString(),
        endsAt: new Date(String(r.ends_at)).toISOString(),
        status: String(r.status),
        customerName: shortName(r.first_name as string | null, r.last_name as string | null),
        service: (r.service_name as string | null) ?? null,
        address: formatAddress(r.address),
        phoneLast4: lastFour(r.primary_phone_e164 as string | null),
        contactId: (r.contact_id as string | null) ?? null
      }));
    return {
      date: String(first?.day ?? date ?? ''),
      timezone: String(first?.tz ?? 'UTC'),
      visits
    };
  });
}

/** The most recent conversations with a short tail of messages. Empty when no messaging module is on. */
export async function getRecentConversations(
  ctx: TenantContextInput,
  opts: Opts = {}
): Promise<ConversationsPayload> {
  return run(ctx, opts, async (tx) => {
    const enabled = await loadEnabledModules(ctx, { tx });
    if (!anyModuleSatisfied(enabled, MESSAGING_MODULES)) return { conversations: [] };
    const rows = (await tx.execute(sql`
      SELECT v.thread_key, v.last_activity_at, v.counterpart_e164,
        c.first_name, c.last_name, c.primary_phone_e164,
        (SELECT coalesce(jsonb_agg(jsonb_build_object('direction', x.direction, 'body', x.body, 'at', x.created_at) ORDER BY x.created_at), '[]'::jsonb)
         FROM (
           SELECT m.direction, m.body, m.created_at FROM messages m
           WHERE m.channel = 'sms' AND (
             (v.contact_id IS NOT NULL AND m.contact_id = v.contact_id)
             OR (v.contact_id IS NULL AND m.contact_id IS NULL
                 AND (CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END) = v.counterpart_e164))
           ORDER BY m.created_at DESC LIMIT ${MAX_MESSAGES_PER_CONVERSATION}) x) AS messages
      FROM message_threads_view v
      LEFT JOIN contacts c ON c.id = v.contact_id
      ORDER BY v.last_activity_at DESC, v.thread_key DESC
      LIMIT ${MAX_CONVERSATIONS}`)) as unknown as Record<string, unknown>[];
    return {
      conversations: rows.map((r) => ({
        id: String(r.thread_key),
        customerName:
          r.first_name || r.last_name
            ? shortName(r.first_name as string | null, r.last_name as string | null)
            : 'Unknown number',
        phoneLast4: lastFour((r.primary_phone_e164 ?? r.counterpart_e164) as string | null),
        lastActivityAt: new Date(String(r.last_activity_at)).toISOString(),
        messages: (
          r.messages as { direction: 'inbound' | 'outbound'; body: string; at: string }[]
        ).map((m) => ({
          direction: m.direction,
          body: String(m.body ?? '').slice(0, 500),
          at: new Date(m.at).toISOString()
        }))
      }))
    };
  });
}
