import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client';
import { describeMedia, type MediaTile } from './media';
import { contacts, memberships, messages, users } from '../db/schema';
import { AppError } from '../errors';
import { MESSAGING_MODULES, requireAnyModule } from '../modules';
import { sendContactMessage, type ContactMessageDeps } from '../messaging/contact-message';
import { withTenant, type TenantContextInput } from '../tenancy';
import { parseInput, uuidSchema } from '../validation';

// SPEC-1-07 two-way inbox. No conversations table: a thread is (tenant, contact) or (tenant, unknown
// number), read from `message_threads_view` (migration 1125). All reads and writes run in withTenant.

export const THREAD_FILTERS = ['all', 'unread', 'mine', 'open', 'closed'] as const;
export type ThreadFilter = (typeof THREAD_FILTERS)[number];
export const INBOX_PAGE_SIZE = 30;
/** SPEC-1-07 section 5: 30 sends per user per minute. */
export const SEND_RATE_LIMIT_PER_MINUTE = 30;

export type ThreadKey = { contactId: string } | { e164: string };
const e164Schema = z.string().regex(/^\+[1-9]\d{6,14}$/);
export const threadKeySchema = z.union([
  z.strictObject({ contactId: uuidSchema }),
  z.strictObject({ e164: e164Schema })
]);

export type ThreadRow = {
  threadKey: string;
  contactId: string | null;
  counterpart: string | null;
  name: string | null;
  lastPreview: string;
  lastDirection: 'inbound' | 'outbound';
  lastStatus: string;
  lastActivityAt: string;
  unreadCount: number;
  assigneeUserId: string | null;
  status: 'open' | 'snoozed' | 'closed';
  snoozedUntil: string | null;
};
export type ThreadPage = { rows: ThreadRow[]; nextCursor: string | null };

const cursorSchema = z.string().regex(/^[^|]+\|.+$/);
const listSchema = z.object({
  filter: z.enum(THREAD_FILTERS).default('all'),
  cursor: cursorSchema.optional()
});

const flat = (t: string, n: number) => {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};

function keyCondition(key: ThreadKey) {
  return 'contactId' in key
    ? sql`m.contact_id = ${key.contactId}`
    : sql`m.contact_id IS NULL AND (CASE WHEN m.direction = 'inbound' THEN m.from_address ELSE m.to_address END) = ${key.e164}`;
}

async function guard(ctx: TenantContextInput) {
  await requireAnyModule(ctx, MESSAGING_MODULES);
}

export async function listThreads(
  ctx: TenantContextInput,
  raw: { filter?: ThreadFilter; cursor?: string } = {}
): Promise<ThreadPage> {
  const q = parseInput(listSchema, raw);
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    const [cAt, cKey] = q.cursor
      ? [q.cursor.split('|')[0]!, q.cursor.slice(q.cursor.indexOf('|') + 1)]
      : [null, null];
    const rows = (await tx.execute(sql`
      SELECT v.thread_key, v.contact_id, v.counterpart_e164, v.last_activity_at, v.unread_count,
        m.body, m.direction, m.status,
        nullif(trim(concat_ws(' ', c.first_name, c.last_name)), '') AS name,
        a.assignee_user_id, a.snoozed_until, coalesce(a.status, 'open') AS thread_status
      FROM message_threads_view v
      JOIN messages m ON m.id = v.last_message_id
      LEFT JOIN contacts c ON c.id = v.contact_id
      LEFT JOIN thread_assignments a ON a.tenant_id = v.tenant_id
        AND (a.contact_id = v.contact_id OR (v.contact_id IS NULL AND a.counterpart_e164 = v.counterpart_e164))
      WHERE ${q.filter === 'unread' ? sql`v.unread_count > 0` : sql`true`}
        AND ${q.filter === 'mine' ? sql`a.assignee_user_id = ${ctx.userId ?? null}` : sql`true`}
        AND ${q.filter === 'closed' ? sql`a.status = 'closed'` : q.filter === 'all' ? sql`true` : sql`(coalesce(a.status, 'open') = 'open' OR (a.status = 'snoozed' AND a.snoozed_until <= now()))`}
        AND ${cAt ? sql`(v.last_activity_at, v.thread_key) < (${cAt}::timestamptz, ${cKey})` : sql`true`}
      ORDER BY v.last_activity_at DESC, v.thread_key DESC
      LIMIT ${INBOX_PAGE_SIZE + 1}`)) as unknown as Record<string, unknown>[];
    const page = rows.slice(0, INBOX_PAGE_SIZE).map((r): ThreadRow => ({
      threadKey: String(r.thread_key),
      contactId: (r.contact_id as string | null) ?? null,
      counterpart: (r.counterpart_e164 as string | null) ?? null,
      name: (r.name as string | null) ?? null,
      lastPreview: flat(String(r.body ?? ''), 120),
      lastDirection: r.direction as 'inbound' | 'outbound',
      lastStatus: String(r.status),
      lastActivityAt: new Date(String(r.last_activity_at)).toISOString(),
      unreadCount: Number(r.unread_count),
      assigneeUserId: (r.assignee_user_id as string | null) ?? null,
      status: r.thread_status as ThreadRow['status'],
      snoozedUntil: r.snoozed_until ? new Date(String(r.snoozed_until)).toISOString() : null
    }));
    const last = page[page.length - 1];
    return {
      rows: page,
      nextCursor:
        rows.length > INBOX_PAGE_SIZE && last ? `${last.lastActivityAt}|${last.threadKey}` : null
    };
  });
}

export type ThreadMessage = {
  id: string;
  direction: 'inbound' | 'outbound';
  body: string;
  status: string;
  errorMessage: string | null;
  createdAt: string;
  hasMedia: boolean;
  media: MediaTile[];
};

export async function getThread(
  ctx: TenantContextInput,
  rawKey: ThreadKey,
  opts: { markRead?: boolean } = {}
): Promise<{
  messages: ThreadMessage[];
  contactName: string | null;
  unknownNumber: string | null;
}> {
  const key = parseInput(threadKeySchema, rawKey);
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    if (opts.markRead && !ctx.readOnly) await markThreadRead(tx, key);
    const rows = (await tx.execute(sql`
      SELECT m.id, m.direction, m.body, m.status, m.error_message, m.created_at,
        coalesce(jsonb_array_length(m.media), 0) > 0 AS has_media, m.media
      FROM messages m WHERE m.channel = 'sms' AND ${keyCondition(key)}
      ORDER BY m.created_at ASC, m.id ASC LIMIT 500`)) as unknown as Record<string, unknown>[];
    let contactName: string | null = null;
    if ('contactId' in key) {
      const [c] = await tx
        .select({ f: contacts.firstName, l: contacts.lastName })
        .from(contacts)
        .where(eq(contacts.id, key.contactId))
        .limit(1);
      contactName = c ? [c.f, c.l].filter(Boolean).join(' ') || null : null;
    }
    return {
      contactName,
      unknownNumber: 'e164' in key ? key.e164 : null,
      messages: rows.map((r) => ({
        id: String(r.id),
        direction: r.direction as 'inbound' | 'outbound',
        body: String(r.body ?? ''),
        status: String(r.status),
        errorMessage: (r.error_message as string | null) ?? null,
        createdAt: new Date(String(r.created_at)).toISOString(),
        hasMedia: Boolean(r.has_media),
        media: describeMedia(r.media)
      }))
    };
  });
}

async function markThreadRead(tx: Tx, key: ThreadKey) {
  await tx.execute(sql`
    UPDATE messages m SET read_at = now()
    WHERE m.direction = 'inbound' AND m.read_at IS NULL AND m.channel = 'sms' AND ${keyCondition(key)}`);
}

export async function markRead(ctx: TenantContextInput, rawKey: ThreadKey): Promise<void> {
  const key = parseInput(threadKeySchema, rawKey);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  await withTenant(ctx, (tx) => markThreadRead(tx, key));
}

async function upsertAssignment(
  tx: Tx,
  ctx: TenantContextInput,
  key: ThreadKey,
  patch: {
    assignee?: string | null;
    status?: 'open' | 'snoozed' | 'closed';
    snoozedUntil?: string | null;
  }
) {
  const contactId = 'contactId' in key ? key.contactId : null;
  const e164 = 'e164' in key ? key.e164 : null;
  const target = contactId
    ? sql`(tenant_id, contact_id) WHERE contact_id IS NOT NULL`
    : sql`(tenant_id, counterpart_e164) WHERE counterpart_e164 IS NOT NULL`;
  await tx.execute(sql`
    INSERT INTO thread_assignments (tenant_id, contact_id, counterpart_e164, assignee_user_id, status, snoozed_until)
    VALUES (${ctx.tenantId}, ${contactId}, ${e164}, ${patch.assignee ?? null}, ${patch.status ?? 'open'}, ${patch.snoozedUntil ?? null})
    ON CONFLICT ${target} DO UPDATE SET
      assignee_user_id = ${'assignee' in patch ? (patch.assignee ?? null) : sql`thread_assignments.assignee_user_id`},
      status = ${patch.status ? patch.status : sql`thread_assignments.status`},
      snoozed_until = ${'snoozedUntil' in patch ? (patch.snoozedUntil ?? null) : sql`thread_assignments.snoozed_until`},
      updated_at = now()`);
}

/** Assigning to a user outside the tenant is refused by the composite FK on memberships (A7). */
export async function assignThread(
  ctx: TenantContextInput,
  rawKey: ThreadKey,
  assigneeUserId: string | null
): Promise<void> {
  const key = parseInput(threadKeySchema, rawKey);
  const assignee = parseInput(uuidSchema.nullable(), assigneeUserId);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  await withTenant(ctx, async (tx) => {
    if (assignee) {
      const [ok] = (await tx.execute(
        sql`SELECT 1 AS ok FROM memberships WHERE tenant_id = ${ctx.tenantId} AND user_id = ${assignee}`
      )) as unknown as { ok: number }[];
      if (!ok)
        throw new AppError('VALIDATION_FAILED', {
          message: 'That person is not on this account.'
        });
    }
    await upsertAssignment(tx, ctx, key, { assignee });
  });
}

export async function setThreadStatus(
  ctx: TenantContextInput,
  rawKey: ThreadKey,
  status: 'open' | 'snoozed' | 'closed',
  snoozedUntil: string | null = null
): Promise<void> {
  const key = parseInput(threadKeySchema, rawKey);
  const s = parseInput(z.enum(['open', 'snoozed', 'closed']), status);
  const until = parseInput(z.iso.datetime({ offset: true }).nullable(), snoozedUntil);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  await withTenant(ctx, (tx) =>
    upsertAssignment(tx, ctx, key, {
      status: s,
      snoozedUntil: s === 'snoozed' ? until : null
    })
  );
}

export type ReplyResult =
  | { status: 'sent'; messageId: string }
  | { status: 'blocked'; message: string }
  | { status: 'failed'; message: string };

const replySchema = z.object({
  body: z.string().trim().min(1).max(1000),
  clientKey: uuidSchema
});

/**
 * SPEC-1-07 reply. Goes through `sendContactMessage`, so the outbound gate and consent rules apply
 * unchanged. A repeat of the same clientKey returns the first message (A4). An unknown-number
 * thread cannot be answered until it is linked to a contact (A8).
 */
export async function sendReply(
  ctx: TenantContextInput,
  rawKey: ThreadKey,
  input: { body: string; clientKey: string },
  deps: ContactMessageDeps = {}
): Promise<ReplyResult> {
  const key = parseInput(threadKeySchema, rawKey);
  const v = parseInput(replySchema, input);
  if (ctx.readOnly || !ctx.userId) throw new AppError('FORBIDDEN');
  await guard(ctx);
  if (!('contactId' in key)) {
    return {
      status: 'blocked',
      message: 'Link this number to a contact before replying.'
    };
  }
  const recent = await withTenant(ctx, async (tx) => {
    const [row] = (await tx.execute(sql`
      SELECT count(*)::int AS n FROM messages
      WHERE direction = 'outbound' AND actor_type = 'user' AND actor_id = ${ctx.userId}
        AND created_at > now() - interval '1 minute'`)) as unknown as { n: number }[];
    return row?.n ?? 0;
  });
  if (recent >= SEND_RATE_LIMIT_PER_MINUTE) {
    return {
      status: 'failed',
      message: 'You are sending texts very fast. Wait a minute and try again.'
    };
  }
  const existing = await withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ id: messages.id })
      .from(messages)
      .where(and(eq(messages.tenantId, ctx.tenantId), sql`client_key = ${v.clientKey}`))
      .limit(1);
    return row?.id ?? null;
  });
  if (existing) return { status: 'sent', messageId: existing };
  const r = await sendContactMessage(
    ctx,
    { contactId: key.contactId, channel: 'sms', body: v.body },
    deps
  );
  if (r.status === 'sent') {
    await withTenant(ctx, (tx) =>
      tx.execute(
        sql`UPDATE messages SET client_key = ${v.clientKey} WHERE id = ${r.messageId} AND client_key IS NULL`
      )
    ).catch(() => undefined); // a concurrent twin already stamped the key; the first send stands
    return r;
  }
  return { status: r.status, message: r.message };
}

/** Attach an unknown number's messages to a contact (the link step of A8). */
export async function linkThreadToContact(
  ctx: TenantContextInput,
  e164: string,
  contactId: string
): Promise<number> {
  const number = parseInput(e164Schema, e164);
  const id = parseInput(uuidSchema, contactId);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    const [c] = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.id, id), isNull(contacts.deletedAt)))
      .limit(1);
    if (!c) throw new AppError('NOT_FOUND');
    const res = (await tx.execute(sql`
      UPDATE messages SET contact_id = ${id}
      WHERE contact_id IS NULL AND channel = 'sms'
        AND (CASE WHEN direction = 'inbound' THEN from_address ELSE to_address END) = ${number}
      RETURNING id`)) as unknown as unknown[];
    return res.length;
  });
}

export type MessageTemplate = { id: string; name: string; body: string };
const templateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  body: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .refine((b) => !/https?:\/\/|www\./i.test(b), 'Links are not allowed in templates.')
});

export async function listTemplates(ctx: TenantContextInput): Promise<MessageTemplate[]> {
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    const rows = (await tx.execute(
      sql`SELECT id, name, body FROM message_templates WHERE archived_at IS NULL ORDER BY name`
    )) as unknown as MessageTemplate[];
    return rows.map((r) => ({ id: r.id, name: r.name, body: r.body }));
  });
}

export async function saveTemplate(
  ctx: TenantContextInput,
  input: { name: string; body: string }
): Promise<string> {
  const v = parseInput(templateSchema, input);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    const [row] = (await tx.execute(sql`
      INSERT INTO message_templates (tenant_id, name, body, created_by)
      VALUES (${ctx.tenantId}, ${v.name}, ${v.body}, ${ctx.userId ?? null}) RETURNING id`)) as unknown as {
      id: string;
    }[];
    return row!.id;
  });
}

export async function archiveTemplate(ctx: TenantContextInput, id: string): Promise<void> {
  const tid = parseInput(uuidSchema, id);
  if (ctx.readOnly) throw new AppError('FORBIDDEN');
  await guard(ctx);
  await withTenant(ctx, (tx) =>
    tx.execute(
      sql`UPDATE message_templates SET archived_at = now() WHERE id = ${tid} AND archived_at IS NULL`
    )
  );
}

/** People who can be assigned a thread: members of this tenant only. */
export async function listAssignees(
  ctx: TenantContextInput
): Promise<{ userId: string; label: string }[]> {
  await guard(ctx);
  return withTenant(ctx, async (tx) => {
    const rows = await tx
      .select({ id: users.id, name: users.name, email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.tenantId, ctx.tenantId))
      .orderBy(asc(users.name), asc(users.email));
    return rows.map((r) => ({ userId: r.id, label: r.name ?? r.email }));
  });
}
