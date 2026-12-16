import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { DataViewer } from '@/features/data-viewer/viewer';
import { resolveViewerCtx } from '@/features/data-viewer/context';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = { title: 'Your data', robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

type SearchParams = Record<string, string | string[] | undefined>;

/** Safe data viewer for a client's own tenant (SPEC-O3). Read-only; export is for owners. */
export default async function ClientDataPage({
  searchParams
}: {
  searchParams: Promise<SearchParams>;
}) {
  const ctx = await resolveViewerCtx('client', undefined);
  if (!ctx) redirect('/sign-in');
  return (
    <PageContainer
      pageTitle='Your data'
      pageDescription='Browse the records in your portal. This view is read-only.'
    >
      <DataViewer ctx={ctx} scope='client' basePath='/dashboard/data' search={await searchParams} />
    </PageContainer>
  );
}
