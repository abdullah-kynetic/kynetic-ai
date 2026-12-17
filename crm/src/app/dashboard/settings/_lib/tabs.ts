import { cookies, headers } from 'next/headers';
import { clientSettingsArea } from '@/config/area-nav';
import { getEnv } from '@/server/env';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext } from '@/server/shell';

/** The Settings area for the signed-in client, with the tabs its modules turn on. */
export async function settingsArea() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  const keys = shell?.tenant ? shell.modules.keys : [];
  return clientSettingsArea(
    keys.includes('shop_ops'),
    getEnv().CUSTOM_DOMAINS_ENABLED && keys.includes('custom_domains')
  );
}
