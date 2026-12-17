import { isViewingAs } from '@/app/admin/view-as-guard';
import { decideAdminAccess } from '@/server/admin';
import type { BillingAdmin } from '@/server/billing/kynetic-billing';
import { AppError } from '@/server/errors';

/**
 * SPEC-3-02 section 5: billing routes need a signed-in admin's own session. A service token or admin key
 * carries no session cookie, so it gets 403 here, as does an admin in a view-as session.
 */
export async function requireBillingAdminSession(request: Request): Promise<BillingAdmin> {
  const access = await decideAdminAccess(request.headers);
  if (access.kind !== 'ok' || access.role !== 'admin') throw new AppError('FORBIDDEN');
  if (await isViewingAs(access.user)) throw new AppError('FORBIDDEN');
  return { userId: access.user.id, via: 'session' };
}
