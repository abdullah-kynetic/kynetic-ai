import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RankGridSection } from '@/components/seo/rank-grid-section';
import { getRankGridOverview } from '@/server/rank-grid';
import { getSeoOverview, type SeoReportSummary } from '@/server/seo';
import { isModuleEnabled } from '@/server/modules';
import { loadShellContext } from '@/server/shell';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { cookies, headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import {
  createSampleRunAction,
  importRunAction,
  paidRunAction,
  setBudgetAction,
  setGbpItemAction,
  setupGbpAction
} from './actions';

export const dynamic = 'force-dynamic';

const label = (s: string) => s.replaceAll('_', ' ');

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function SeoPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) forbidden();
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  if (!(await isModuleEnabled(ctx, 'seo'))) forbidden();
  const { checklist, keywords, citations, reports } = await getSeoOverview(ctx);
  const runParam = one(query.run);
  const grid = await getRankGridOverview(ctx, {
    runId: runParam && /^[0-9a-f-]{36}$/i.test(runParam) ? runParam : undefined
  });
  const canWrite = shell.role === 'admin' && !shell.viewAs?.readOnly;
  const latest = reports[0];
  const summary = latest?.summary as SeoReportSummary | undefined;
  return (
    <PageContainer
      pageTitle='SEO'
      pageDescription='What we are working on to get you found, and how it is going'
    >
      <div className='grid gap-4 md:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle>Checklist</CardTitle>
          </CardHeader>
          <CardContent>
            {checklist.length ? (
              <ul className='space-y-2'>
                {checklist.map((item) => (
                  <li key={item.id}>
                    <span className='font-medium'>{item.title}</span>
                    <span className='text-muted-foreground'> · {label(item.status)}</span>
                    {item.notes && <p className='text-sm'>{item.notes}</p>}
                  </li>
                ))}
              </ul>
            ) : (
              <p>Your checklist is being set up.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Keywords</CardTitle>
          </CardHeader>
          <CardContent>
            {keywords.length ? (
              <ul className='space-y-2'>
                {keywords.map((k) => (
                  <li key={k.id}>
                    {k.keyword}
                    {k.location && ` in ${k.location}`}
                    <span className='text-muted-foreground'>
                      {' · '}
                      {k.latest
                        ? k.latest.position
                          ? `position ${k.latest.position} (${k.latest.capturedOn})`
                          : `not in the top 100 (${k.latest.capturedOn})`
                        : 'not checked yet'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No keywords are tracked yet.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Directory listings</CardTitle>
          </CardHeader>
          <CardContent>
            {citations.length ? (
              <ul className='space-y-2'>
                {citations.map((c) => (
                  <li key={c.id}>
                    {c.directory}
                    <span className='text-muted-foreground'> · {c.status}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Listings have not been checked yet.</p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Latest monthly report</CardTitle>
          </CardHeader>
          <CardContent>
            {latest && summary ? (
              <>
                <p className='text-sm text-muted-foreground'>
                  {summary.period} · {latest.status === 'reviewed' ? 'reviewed' : 'draft'}
                </p>
                <ul className='mt-2 list-disc space-y-1 pl-5'>
                  {summary.highlights.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
                <p className='mt-3 text-sm text-muted-foreground'>{summary.note}</p>
              </>
            ) : (
              <p>The first monthly report will appear here.</p>
            )}
          </CardContent>
        </Card>
      </div>
      {grid.enabled && (
        <div className='mt-4'>
          <RankGridSection
            data={grid}
            basePath='/dashboard/reputation/seo'
            canWrite={canWrite}
            error={one(query.grid_error)}
            actions={
              canWrite
                ? {
                    sample: createSampleRunAction,
                    importRun: importRunAction,
                    paid: paidRunAction,
                    budget: setBudgetAction,
                    gbpSave: setGbpItemAction,
                    gbpSetup: setupGbpAction
                  }
                : undefined
            }
          />
        </div>
      )}
    </PageContainer>
  );
}
