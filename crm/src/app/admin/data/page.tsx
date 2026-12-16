import PageContainer from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { DataViewer } from '@/features/data-viewer/viewer';
import { resolveViewerCtx } from '@/features/data-viewer/context';
import { decideAdminAccess, listAuditTenantOptions } from '@/server/admin';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';

export const metadata: Metadata = { title: 'Data viewer' };
export const dynamic = 'force-dynamic';

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Safe data viewer for Kynetic staff (SPEC-O3). Read-only. Pick a client, then a table. Every open
 * is audited; partners see contact details masked and only the owner can unmask.
 */
export default async function AdminDataPage({
  searchParams
}: {
  searchParams: Promise<SearchParams>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind === 'sign_in') redirect('/sign-in');
  if (access.kind !== 'ok') forbidden();
  const sp = await searchParams;
  const tenant = typeof sp.tenant === 'string' ? sp.tenant : undefined;
  const tenants = await listAuditTenantOptions({ userId: access.user.id, role: access.role });
  const valid = tenant && tenants.some((t) => t.id === tenant) ? tenant : undefined;
  const ctx = valid ? await resolveViewerCtx('admin', valid) : null;
  return (
    <PageContainer
      pageTitle='Data viewer'
      pageDescription='Browse a client’s records, read-only. Every open is logged.'
    >
      <form method='get' className='mb-4 flex flex-wrap items-end gap-3' role='search'>
        <div className='grid gap-1.5'>
          <Label htmlFor='dv-tenant'>Client</Label>
          <NativeSelect id='dv-tenant' name='tenant' defaultValue={valid ?? ''} className='w-72'>
            <option value=''>Choose a client</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type='submit' className='min-h-11'>
          Open
        </Button>
      </form>
      {ctx && valid ? (
        <DataViewer ctx={ctx} scope='admin' basePath='/admin/data' search={sp} tenantId={valid} />
      ) : (
        <p className='text-muted-foreground text-sm'>Choose a client to browse their data.</p>
      )}
    </PageContainer>
  );
}
