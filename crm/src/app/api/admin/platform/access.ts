import { isViewingAs } from '@/app/admin/view-as-guard';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import type { PlatformContext } from '@/server/tenancy';

/**
 * SPEC-7-08 section 5: platform admin routes need a signed-in Kynetic staff session past the second
 * factor. Admin and VA (read-only partner and support staff) may read; a client user, a signed-out
 * visitor and a view-as session get 403 and no data (SPEC-7-08-I3).
 */
export async function requirePlatformStaff(request: Request): Promise<PlatformContext> {
  const access = await decideAdminAccess(new Headers(request.headers));
  if (access.kind !== 'ok') throw new AppError('FORBIDDEN');
  if (await isViewingAs(access.user)) throw new AppError('FORBIDDEN');
  return { userId: access.user.id, role: access.role };
}
