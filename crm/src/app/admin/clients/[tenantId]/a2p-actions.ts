'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { decideAdminAccess } from '@/server/admin';
import { setA2pTrackingStatus, type A2pPart, type A2pPartStatus } from '@/server/messaging';
import { isViewingAs } from '../../view-as-guard';

/** SPEC-1-21: a Kynetic admin records where the brand or campaign stands. Status only; no provider call. */
export async function saveA2pStatusAction(formData: FormData) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const tenantId = String(formData.get('tenantId'));
  await setA2pTrackingStatus(
    { tenantId, userId: access.user.id, role: 'admin' },
    {
      part: String(formData.get('part')) as A2pPart,
      status: String(formData.get('status')) as A2pPartStatus,
      reason: String(formData.get('reason') ?? '')
    }
  );
  revalidatePath(`/admin/clients/${tenantId}`);
  revalidatePath(`/admin/clients/${tenantId}/checklist`);
}
