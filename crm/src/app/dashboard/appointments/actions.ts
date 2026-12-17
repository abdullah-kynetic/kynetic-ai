'use server';

import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { bookAppointment, cancelAppointment, updateAppointment } from '@/server/appointments';
import { searchContacts } from '@/server/contacts';
import { audit } from '@/server/audit';
import { getDb } from '@/server/db/client';
import { AppError, RateLimitedError } from '@/server/errors';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { enforceSearchRateLimit } from '@/server/security/rate-limit';
import { loadShellContext } from '@/server/shell';
import { withTenant } from '@/server/tenancy';
import type { MoveResult } from '@/components/appointments/calendar-interactive';

async function context() {
  const [h, c] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    c.get('tenant_id')?.value,
    undefined,
    c.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) throw new Error('unauthorized');
  const ctx = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role
  };
  return { shell, ctx };
}

async function refuseViewAsWrite(
  shell: Awaited<ReturnType<typeof context>>['shell'],
  ctx: Awaited<ReturnType<typeof context>>['ctx']
) {
  if (!shell.viewAs?.readOnly) return;
  await withTenant(ctx, (tx) =>
    audit(tx, { action: 'viewas.write_denied', entity: 'appointment' })
  );
  throw new AppError('FORBIDDEN');
}

export async function searchAppointmentContacts(
  query: string
): Promise<
  | { ok: true; results: { id: string; name: string; phone: string | null }[] }
  | { ok: false; error: string }
> {
  const { shell, ctx } = await context();
  try {
    await enforceSearchRateLimit(getDb(), shell.user.id);
  } catch (error) {
    if (error instanceof RateLimitedError)
      return { ok: false, error: 'Too many searches. Try again shortly.' };
    throw error;
  }
  const q = query.trim();
  if (q.length < 2) return { ok: true, results: [] };
  const result = await searchContacts(ctx, { q, perPage: 10 });
  return {
    ok: true,
    results: result.rows.map((row) => ({
      id: row.id,
      name: [row.firstName, row.lastName].filter(Boolean).join(' ') || 'Unnamed contact',
      phone: row.primaryPhoneE164
    }))
  };
}

/**
 * SPEC-2-04: moves an appointment from the calendar (drag, keyboard dialog or phone drawer). The
 * client sends the updatedAt it last saw, so a move over another staff member's newer change is
 * refused (`stale`) instead of overwriting it. An overlap is `conflict` and changes nothing.
 */
export async function moveAppointmentAction(
  id: string,
  startsAt: string,
  endsAt: string,
  expectedUpdatedAt: string
): Promise<MoveResult> {
  const { shell, ctx } = await context();
  try {
    await refuseViewAsWrite(shell, ctx);
    const moved = await updateAppointment(
      ctx,
      id,
      { startsAt: new Date(startsAt), endsAt: new Date(endsAt) },
      { expectedUpdatedAt }
    );
    revalidatePath('/dashboard/appointments');
    return { ok: true, updatedAt: moved.updatedAt };
  } catch (error) {
    if (error instanceof AppError && error.code === 'CONFLICT')
      return { ok: false, reason: error.message === 'stale_version' ? 'stale' : 'conflict' };
    if (error instanceof AppError && error.code === 'FORBIDDEN')
      return { ok: false, reason: 'read_only' };
    if (error instanceof AppError && error.code === 'VALIDATION_FAILED')
      return { ok: false, reason: 'invalid' };
    throw error;
  }
}

export async function setAppointmentStatusAction(id: string, status: 'completed' | 'no_show') {
  const { shell, ctx } = await context();
  await refuseViewAsWrite(shell, ctx);
  await updateAppointment(ctx, id, { status });
  revalidatePath('/dashboard/appointments');
}

export async function createAppointmentAction(form: FormData) {
  const { shell, ctx } = await context();
  await refuseViewAsWrite(shell, ctx);
  await bookAppointment(
    ctx,
    {
      contactId: String(form.get('contactId') || '') || null,
      dealId: String(form.get('dealId') || '') || null,
      startsAt: new Date(String(form.get('startsAt'))),
      endsAt: new Date(String(form.get('endsAt'))),
      notes: String(form.get('notes') || '') || null
    },
    { bookedBy: 'user' }
  );
  revalidatePath('/dashboard/appointments');
}

export async function cancelAppointmentAction(id: string) {
  const { shell, ctx } = await context();
  await refuseViewAsWrite(shell, ctx);
  await cancelAppointment(ctx, id);
  revalidatePath('/dashboard/appointments');
}
