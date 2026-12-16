'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { contactsScope } from '@/server/contacts';
import {
  assignThread,
  linkThreadToContact,
  markRead,
  saveTemplate,
  sendReply,
  setThreadStatus,
  threadKeySchema,
  type ReplyResult,
  type ThreadKey
} from '@/server/inbox';

// Server actions behind the inbox (SPEC-1-07). The tenant and actor come from the session; the
// permission is `tenant_data.write` for anything that changes data. Sending still goes through the gate.

const NO_ACCESS: ReplyResult = {
  status: 'failed',
  message: 'Ask an owner for access to send texts.'
};
type Plain = { ok: true } | { ok: false; message: string };
const DENIED: Plain = { ok: false, message: 'Ask an owner for access.' };
const fail = (e: unknown): Plain => ({
  ok: false,
  message: e instanceof Error ? e.message : 'Something went wrong. Try again.'
});

export async function sendReplyAction(
  rawKey: ThreadKey,
  body: string,
  clientKey: string
): Promise<ReplyResult> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return NO_ACCESS;
  try {
    const r = await sendReply(ctx, rawKey, { body, clientKey });
    revalidatePath('/dashboard/messages');
    return r;
  } catch (e) {
    return {
      status: 'failed',
      message: e instanceof Error ? e.message : 'The text could not be sent.'
    };
  }
}

export async function markReadAction(rawKey: ThreadKey): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    await markRead(ctx, threadKeySchema.parse(rawKey));
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function assignThreadAction(rawKey: ThreadKey, userId: string | null): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    await assignThread(ctx, rawKey, userId);
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function setThreadStatusAction(
  rawKey: ThreadKey,
  status: 'open' | 'closed'
): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    await setThreadStatus(ctx, rawKey, z.enum(['open', 'closed']).parse(status));
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function saveTemplateAction(name: string, body: string): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    await saveTemplate(ctx, { name, body });
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function linkThreadAction(e164: string, contactId: string): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    await linkThreadToContact(ctx, e164, contactId);
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

export async function snoozeThreadAction(rawKey: ThreadKey, hours: number): Promise<Plain> {
  const ctx = await contactsScope(await headers(), 'tenant_data.write');
  if (!ctx) return DENIED;
  try {
    const h = z
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .parse(hours);
    await setThreadStatus(
      ctx,
      rawKey,
      'snoozed',
      new Date(Date.now() + h * 3_600_000).toISOString()
    );
    revalidatePath('/dashboard/messages');
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
