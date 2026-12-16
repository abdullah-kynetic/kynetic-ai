import { sql } from 'drizzle-orm';
import type { Tx } from '../db/client';

// SPEC-1-06. Reply templates for STOP, HELP and START. Null means the built-in default.

export type ReplyKind = 'stop' | 'help' | 'start';
export type ReplyTemplates = { stop: string | null; help: string | null; start: string | null };

export function defaultReply(kind: ReplyKind, business: string, phone?: string | null): string {
  if (kind === 'stop')
    return `You are unsubscribed from ${business} texts. No more messages will be sent.`;
  if (kind === 'start')
    return `${business}: you are resubscribed to texts. Reply STOP to opt out, HELP for help.`;
  const contact = phone ? ` Call ${phone}.` : '';
  return `${business}: for help, contact us directly.${contact} Reply stop to opt out.`;
}

/** Returns an error message, or null when the template is acceptable. */
export function validateReplyTemplate(
  kind: ReplyKind,
  text: string,
  business: string
): string | null {
  const t = text.trim();
  if (!t) return 'The reply cannot be empty.';
  if (t.length > 320) return 'The reply is too long (320 characters at most).';
  if (/https?:\/\/|www\./i.test(t)) return 'Links are not allowed in these replies.';
  if (!t.toLowerCase().includes(business.toLowerCase()))
    return 'The reply must include the business name.';
  if (kind === 'help' && !/stop/i.test(t))
    return 'The help reply must tell people how to stop (the word STOP).';
  return null;
}

export async function loadTemplates(tx: Tx, tenantId: string): Promise<ReplyTemplates> {
  const rows = await tx.execute<{
    stop_reply: string | null;
    help_reply: string | null;
    start_reply: string | null;
  }>(
    sql`SELECT stop_reply, help_reply, start_reply FROM tenant_messaging_settings WHERE tenant_id = ${tenantId}`
  );
  const r = rows[0];
  return {
    stop: r?.stop_reply ?? null,
    help: r?.help_reply ?? null,
    start: r?.start_reply ?? null
  };
}

/** Staff action body (permission check happens in the caller). Validates, then upserts. */
export async function saveReplyTemplate(
  tx: Tx,
  tenantId: string,
  kind: ReplyKind,
  text: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [t] = await tx.execute<{ name: string }>(
    sql`SELECT name FROM tenants WHERE id = ${tenantId}`
  );
  const error = validateReplyTemplate(kind, text, t?.name ?? '');
  if (error) return { ok: false, error };
  const col =
    kind === 'stop' ? sql`stop_reply` : kind === 'help' ? sql`help_reply` : sql`start_reply`;
  await tx.execute(
    sql`INSERT INTO tenant_messaging_settings (tenant_id, ${col}) VALUES (${tenantId}, ${text.trim()})
        ON CONFLICT (tenant_id) DO UPDATE SET ${col} = ${text.trim()}, updated_at = now()`
  );
  return { ok: true };
}
