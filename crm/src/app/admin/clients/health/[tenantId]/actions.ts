'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import { setTenantSuspended } from '@/server/platform';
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
