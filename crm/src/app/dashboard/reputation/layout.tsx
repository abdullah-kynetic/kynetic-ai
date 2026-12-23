import { cookies, headers } from 'next/headers';
import { AreaLayout } from '@/components/layout/area-layout';
import { clientReputationArea } from '@/config/area-nav';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { loadShellContext } from '@/server/shell';

export default async function ReputationAreaLayout({ children }: { children: React.ReactNode }) {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  const seo = shell?.tenant ? shell.modules.keys.includes('seo') : false;
  return <AreaLayout area={clientReputationArea(seo)}>{children}</AreaLayout>;
}
