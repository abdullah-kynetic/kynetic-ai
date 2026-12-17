'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import {
  cancelTenantDeletion,
  requestTenantDeletion,
  resumeTenantDeletion,
  setTenantSuspended
} from '@/server/platform';
import { isViewingAs } from '../../../view-as-guard';

/** Suspend or resume after the typed slug matches (SPEC-7-08 A6). Admin only (A14). */
export async function setSuspendedAction(tenantId: string, suspend: boolean, formData: FormData) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const back = `/admin/clients/health/${tenantId}`;
  let changed = false;
  try {
    const result = await setTenantSuspended(
      { userId: access.user.id, role: 'admin' },
      tenantId,
      String(formData.get('slug') ?? ''),
      suspend
    );
    changed = result.changed;
  } catch (error) {
    if (error instanceof AppError && error.code === 'VALIDATION_FAILED')
      redirect(`${back}?error=slug`);
    if (error instanceof AppError && error.code === 'CONFLICT')
      redirect(`${back}?error=offboarded`);
    if (error instanceof AppError && error.code === 'NOT_FOUND') redirect(`${back}?error=missing`);
    redirect(`${back}?error=failed`);
  }
  revalidatePath(back);
  revalidatePath('/admin/clients/health');
  redirect(`${back}?done=${changed ? (suspend ? 'suspended' : 'resumed') : 'same'}`);
}

/** The deletion reason codes the page has copy for; anything else shows the generic failure. */
const DELETE_REASONS = new Set([
  'FLAG_OFF',
  'PROTECTED',
  'LEGAL_HOLD',
  'NOT_OFFBOARDED',
  'DUE_DATE_NOT_REACHED',
  'RECORDINGS_WAIVER_MISSING',
  'NO_GOOD_BACKUP',
  'EXPORT_NOT_DOWNLOADED',
  'ACTIVE_JOBS',
  'OPEN_REQUEST',
  'ALREADY_RUNNING',
  'NOT_FAILED'
]);

function deleteErrorSlug(error: unknown): string {
  if (error instanceof AppError) {
    if (error.code === 'VALIDATION_FAILED') return 'delete_typed';
    if (error.code === 'RATE_LIMITED') return 'delete_rate';
    if (error.code === 'NOT_FOUND') return 'missing';
    const reason = error.fieldErrors?.reason?.[0];
    if (error.code === 'CONFLICT' && reason && DELETE_REASONS.has(reason))
      return `delete_${reason}`;
  }
  return 'failed';
}

async function adminOnly() {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  return { userId: access.user.id, role: 'admin' as const };
}

/** Opens a deletion request (SPEC-7-08 section 5). Every check runs again on the server. */
export async function requestDeletionAction(tenantId: string, formData: FormData) {
  const ctx = await adminOnly();
  const back = `/admin/clients/health/${tenantId}`;
  try {
    await requestTenantDeletion(ctx, tenantId, {
      slug: String(formData.get('slug') ?? ''),
      phrase: String(formData.get('phrase') ?? ''),
      waiverNote: String(formData.get('waiverNote') ?? '')
    });
  } catch (error) {
    redirect(`${back}?error=${deleteErrorSlug(error)}`);
  }
  revalidatePath(back);
  redirect(`${back}?done=delete_requested`);
}

export async function cancelDeletionAction(tenantId: string, requestId: string) {
  const ctx = await adminOnly();
  const back = `/admin/clients/health/${tenantId}`;
  try {
    await cancelTenantDeletion(ctx, requestId);
  } catch (error) {
    redirect(`${back}?error=${deleteErrorSlug(error)}`);
  }
  revalidatePath(back);
  redirect(`${back}?done=delete_cancelled`);
}

/** A person decides to carry on after a failure; the job resumes at the step it stopped on. */
export async function resumeDeletionAction(tenantId: string, requestId: string) {
  const ctx = await adminOnly();
  const back = `/admin/clients/health/${tenantId}`;
  try {
    await resumeTenantDeletion(ctx, requestId);
  } catch (error) {
    redirect(`${back}?error=${deleteErrorSlug(error)}`);
  }
  revalidatePath(back);
  redirect(`${back}?done=delete_resumed`);
}
