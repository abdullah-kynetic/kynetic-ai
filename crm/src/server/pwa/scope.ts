import { requireUser } from '../auth';
import { resolveActor } from '../auth/actor';
import { can } from '../auth/permissions';
import { AppError } from '../errors';
import { loadShellContext } from '../shell';
import type { TenantContextInput } from '../tenancy';

function cookie(headers: Headers, name: string): string | undefined {
  for (const part of (headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/**
 * The signed-in client user's tenant context for PWA and field routes. Only a real owner or staff member
 * of the tenant passes: Kynetic staff and view-as sessions are refused, so impersonated data is never
 * returned here and never cached on a phone (SPEC-6-07 section 12).
 */
export async function clientUserScope(
  headers: Headers,
  permission: 'tenant_data.read' | 'tenant_data.write' = 'tenant_data.read'
): Promise<TenantContextInput & { userId: string; role: 'owner' | 'staff' }> {
  const user = await requireUser(headers);
  const shell = await loadShellContext(headers, cookie(headers, 'tenant_id'));
  if (!shell?.tenant || shell.viewAs || (shell.role !== 'owner' && shell.role !== 'staff'))
    throw new AppError('FORBIDDEN');
  const actor = await resolveActor(user, shell.tenant.id);
  if (!can(actor, permission, shell.tenant.id)) throw new AppError('FORBIDDEN');
  return { tenantId: shell.tenant.id, userId: user.id, role: shell.role };
}
