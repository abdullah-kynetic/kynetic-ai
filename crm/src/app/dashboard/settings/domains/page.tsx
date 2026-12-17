import { cookies, headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { getEnv } from '@/server/env';
import { listHosts } from '@/server/hosts';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { isModuleEnabled } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import type { TenantContextInput } from '@/server/tenancy';
import { SettingsPage } from '../settings-page';
import { COPY } from './copy';
import { DomainsManager } from './domains-manager';
import { toView } from './view';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Domains' };

// SPEC-7-05 section 10: Settings > Domains. The flag and the module decide what shows; Kynetic
// staff (acting through View as client, not read-only) add and change domains (OQ-7-04 default).
export default async function DomainsSettingsPage() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) forbidden();
  const ctx: TenantContextInput = {
    tenantId: shell.tenant.id,
    userId: shell.user.id,
    role: shell.role,
    ...(shell.viewAs?.readOnly ? { readOnly: true } : {})
  };
  const flagOn = getEnv().CUSTOM_DOMAINS_ENABLED;
  const moduleOn = await isModuleEnabled(ctx, 'custom_domains');
  const hosts = moduleOn ? (await listHosts(ctx)).map(toView) : [];
  const portalAddress = `${new URL(getEnv().APP_BASE_URL).host}/book/…`;

  return (
    <SettingsPage
      pageTitle='Domains'
      pageDescription='Run your booking page and forms on your own web address'
      access={moduleOn}
      accessFallback={COPY.moduleOff}
    >
      <DomainsManager
        initialHosts={hosts}
        flagOn={flagOn}
        canManage={ctx.role === 'admin' && !ctx.readOnly}
        canCheck={ctx.role === 'owner' || (ctx.role === 'admin' && !ctx.readOnly)}
        portalAddress={portalAddress}
      />
    </SettingsPage>
  );
}
