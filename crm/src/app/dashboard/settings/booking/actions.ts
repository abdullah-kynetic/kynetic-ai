'use server';

import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import {
  createException,
  createResource,
  createService,
  deleteException,
  setResourceRules,
  updateBookingSettings,
  updateResource,
  updateService
} from '@/server/appointments';
import { audit } from '@/server/audit';
import { AppError, ValidationError } from '@/server/errors';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext } from '@/server/shell';
import { withTenant } from '@/server/tenancy';
import type { Tx } from '@/server/db/client';

// SPEC-2-01 section 10 booking settings writes. Owners only; View as client is read-only.
export type SettingsResult =
  | { ok: true }
  | { ok: false; message: string; fieldErrors?: Record<string, string[]> };

const NOT_SAVED = 'We could not save that. Nothing was changed.';
const NO_PERMISSION = 'Ask an owner or manager to change booking settings.';

async function run(
  fn: (tx: Tx, c: { tenantId: string; userId: string }) => Promise<unknown>
): Promise<SettingsResult> {
  const [h, ck] = await Promise.all([headers(), cookies()]);
  const shell = await loadShellContext(
    h,
    ck.get('tenant_id')?.value,
    undefined,
    ck.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell?.tenant) return { ok: false, message: NO_PERMISSION };
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  if (shell.viewAs?.readOnly || shell.role !== 'owner') {
    if (shell.viewAs?.readOnly)
      await withTenant(ctx, (tx) =>
        audit(tx, { action: 'viewas.write_denied', entity: 'booking_settings' })
      );
    return { ok: false, message: NO_PERMISSION };
  }
  try {
    await withTenant(ctx, (tx) => fn(tx, { tenantId: ctx.tenantId, userId: ctx.userId }));
  } catch (e) {
    if (e instanceof ValidationError || (e instanceof AppError && e.fieldErrors)) {
      return { ok: false, message: NOT_SAVED, fieldErrors: (e as AppError).fieldErrors };
    }
    if (e instanceof AppError && e.code === 'CONFLICT') {
      return { ok: false, message: `${NOT_SAVED} ${conflictText(e.message)}` };
    }
    if (e instanceof AppError) return { ok: false, message: NOT_SAVED };
    throw e;
  }
  revalidatePath('/dashboard/settings/booking');
  return { ok: true };
}

function conflictText(code: string): string {
  if (/slug/.test(code)) return 'Another service already uses that short name.';
  if (/name/.test(code)) return 'That name is already in use.';
  if (/future|appointments/.test(code))
    return 'It still has upcoming appointments. Move them first.';
  return '';
}

export async function createServiceAction(body: unknown) {
  return run((tx, c) => createService(tx, c, body));
}
export async function updateServiceAction(id: string, body: unknown) {
  return run((tx, c) => updateService(tx, c, id, body));
}
export async function createResourceAction(body: unknown) {
  return run((tx, c) => createResource(tx, c, body));
}
export async function updateResourceAction(id: string, body: unknown) {
  return run((tx, c) => updateResource(tx, c, id, body));
}
export async function saveRulesAction(resourceId: string, body: unknown) {
  return run((tx, c) => setResourceRules(tx, c, resourceId, body));
}
export async function createExceptionAction(body: unknown) {
  return run((tx, c) => createException(tx, c, body));
}
export async function deleteExceptionAction(id: string) {
  return run((tx, c) => deleteException(tx, c, id));
}
export async function saveReminderSettingsAction(body: unknown) {
  return run((tx, c) => updateBookingSettings(tx, c, body));
}
