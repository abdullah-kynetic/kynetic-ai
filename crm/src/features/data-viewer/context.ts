import 'server-only';
import { cookies, headers } from 'next/headers';
import { decideAdminAccess } from '@/server/admin';
import { loadShellContext } from '@/server/shell';
import type { TenantContextInput } from '@/server/tenancy';

export type ViewerScope = 'admin' | 'client';

/**
 * The tenant context the viewer reads under. Staff pick a client; the context is read-only and the
 * role comes from the session, never from the request. A client reads only their own tenant.
 */
export async function resolveViewerCtx(
  scope: ViewerScope,
  tenantId: string | undefined
): Promise<TenantContextInput | null> {
  const requestHeaders = await headers();
  if (scope === 'admin') {
    const access = await decideAdminAccess(requestHeaders);
    if (access.kind !== 'ok' || !tenantId) return null;
    return { tenantId, userId: access.user.id, role: access.role, readOnly: true };
  }
  const cookieStore = await cookies();
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell?.tenant) return null;
  return {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role,
    readOnly: shell.role === 'admin' || shell.role === 'va'
  };
}
