import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { moduleSatisfied, type ModuleKey } from '@/server/modules/keys';
import { loadShellContext } from '@/server/shell';

/** Tenant scope and module state for the staff money pages. Sends an anonymous visitor to sign-in. */
export async function moneyPageContext(module: 'quotes' | 'invoices') {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) notFound();
  const enabled = {
    keys: new Set<ModuleKey>(shell.modules.keys),
    crmLevel: shell.modules.crmLevel
  };
  return {
    on: moduleSatisfied(enabled, { module }),
    business: shell.tenant.name,
    ctx: { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role },
    isOwner: shell.role === 'owner' || shell.role === 'admin'
  };
}
