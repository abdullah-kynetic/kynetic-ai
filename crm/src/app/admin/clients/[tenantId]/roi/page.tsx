import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ClientRoiView } from '@/components/admin/client-roi-view';
import { decideAdminAccess } from '@/server/admin';
import { getClientRoi } from '@/server/agency/client-roi';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import { linkRoiAuditAction } from './actions';

export const metadata: Metadata = { title: 'Payback and ROI' };
export const dynamic = 'force-dynamic';

export default async function ClientRoiPage({
  params,
  searchParams
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { tenantId } = await params;
  const { error } = await searchParams;
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  const roi = await getClientRoi({ userId: access.user.id, role: access.role }, tenantId);
  const link = linkRoiAuditAction.bind(null, tenantId);
  return (
    <PageContainer
      pageTitle='Payback and ROI'
      pageDescription="This client's systems priced from the saved audit numbers, with three scenarios. Staff only."
    >
      {error && (
        <p role='alert' className='text-destructive text-sm'>
          That audit could not be linked ({error}).
        </p>
      )}
      <ClientRoiView roi={roi} />
      <form
        action={link}
        className='bg-card flex flex-wrap items-end gap-3 rounded-[var(--radius-card)] border p-4'
      >
        <label htmlFor='roi-kind' className='text-sm'>
          Audit from
          <select
            id='roi-kind'
            name='kind'
            className='bg-background mt-1 block min-h-11 rounded-[var(--radius-control)] border px-3'
          >
            <option value='prospect'>Prospect</option>
            <option value='deal'>Deal</option>
          </select>
        </label>
        <label htmlFor='roi-audit-id' className='text-sm'>
          Id
          <Input id='roi-audit-id' name='auditId' required className='mt-1' />
        </label>
        <Button type='submit'>Link audit</Button>
      </form>
    </PageContainer>
  );
}
