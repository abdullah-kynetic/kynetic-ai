import { RankGridSection } from '@/components/seo/rank-grid-section';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { decideAdminAccess } from '@/server/admin';
import { ModuleDisabledError } from '@/server/modules';
import { getRankGridOverview } from '@/server/rank-grid';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { forbidden } from 'next/navigation';
import {
  createSampleRunAction,
  importRunAction,
  paidRunAction,
  setBudgetAction,
  setGbpItemAction,
  setupGbpAction
} from './actions';

export const metadata: Metadata = { title: 'Rank grid and GBP checklist' };
export const dynamic = 'force-dynamic';

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// SPEC-SEO addendum. Where a Kynetic admin adds rank grid runs and works the GBP checklist for one client.
// The client reads the result on their own SEO page.
export default async function AdminRankGridPage({
  params,
  searchParams
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ tenantId }, query] = await Promise.all([params, searchParams]);
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  const run = one(query.run);
  let data: Awaited<ReturnType<typeof getRankGridOverview>> | { disabled: string };
  try {
    data = await getRankGridOverview(
      { tenantId, userId: access.user.id, role: 'admin', readOnly: true },
      { runId: run && /^[0-9a-f-]{36}$/i.test(run) ? run : undefined }
    );
  } catch (error) {
    if (!(error instanceof ModuleDisabledError)) throw error;
    data = { disabled: 'The seo module is not switched on for this client.' };
  }
  const bind = <A extends unknown[]>(fn: (tenantId: string, ...rest: A) => Promise<unknown>) =>
    fn.bind(null, tenantId) as (...rest: A) => Promise<void>;
  return (
    <PageContainer
      pageTitle='Rank grid and GBP checklist'
      pageDescription='Add rank grid runs and work the Google Business Profile checklist. The client reads the result on their SEO page.'
    >
      {'disabled' in data ? (
        <p role='note'>{data.disabled}</p>
      ) : !data.enabled ? (
        <p role='note'>The rank grid is switched off (RANK_GRID_ENABLED is false).</p>
      ) : (
        <RankGridSection
          data={data}
          basePath={`/admin/clients/${tenantId}/rank-grid`}
          canWrite
          error={one(query.grid_error)}
          actions={{
            sample: bind(createSampleRunAction),
            importRun: bind(importRunAction),
            paid: bind(paidRunAction),
            budget: bind(setBudgetAction),
            gbpSave: bind(setGbpItemAction),
            gbpSetup: bind(setupGbpAction)
          }}
        />
      )}
    </PageContainer>
  );
}
