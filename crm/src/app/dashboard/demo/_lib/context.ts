import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { isSampleDemoSlug } from '@/server/demo/sample-remodeling';
import { loadShellContext } from '@/server/shell';
import type { TenantContextInput } from '@/server/tenancy';

/**
 * First line of every demo page. These screens exist only for the two sample tenants: any other
 * client gets a 404, so they are never reachable on a real account.
 */
export async function demoContext(): Promise<{ ctx: TenantContextInput; businessName: string }> {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant || !isSampleDemoSlug(shell.tenant.slug)) notFound();
  return {
    ctx: {
      tenantId: shell.tenant.id,
      userId: shell.user.id,
      role: shell.role,
      ...(shell.viewAs ? { readOnly: true } : {})
    },
    businessName: shell.tenant.name
  };
}
