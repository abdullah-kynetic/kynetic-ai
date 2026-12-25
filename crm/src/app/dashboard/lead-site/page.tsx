import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  getLeadSite,
  loadProofReport,
  currentPeriod,
  money,
  STACK_LABELS
} from '@/server/lead-sites';
import { loadShellContext } from '@/server/shell';
import { VIEW_AS_COOKIE } from '@/server/impersonation';
import { cookies, headers } from 'next/headers';
import { forbidden, notFound, redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

const PERIOD = /^\d{4}-(0[1-9]|1[0-2])-01$/;

export default async function LeadSitePage({
  searchParams
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  const [cookieStore, requestHeaders, query] = await Promise.all([
    cookies(),
    headers(),
    searchParams
  ]);
  const shell = await loadShellContext(
    requestHeaders,
    cookieStore.get('tenant_id')?.value,
    undefined,
    cookieStore.get(VIEW_AS_COOKIE)?.value
  );
  if (!shell) redirect('/sign-in');
  if (!shell.tenant) forbidden();
  const ctx = { tenantId: shell.tenant.id, userId: shell.user.id, role: shell.role };
  const site = await getLeadSite(ctx);
  if (!site) notFound();
  const period = query.period && PERIOD.test(query.period) ? query.period : currentPeriod();
  const report = await loadProofReport(ctx, period);
  if (!report) notFound();
  const link = (fmt: string) => `/dashboard/lead-site/export?period=${period}&format=${fmt}`;
  return (
    <PageContainer
      pageTitle={`${site.serviceLabel} in ${site.town}`}
      pageDescription='Calls, form requests and rankings for this lead site'
    >
      {report.sample && <p role='status'>Sample data. These numbers are not from real callers.</p>}
      <div className='grid gap-4 md:grid-cols-4'>
        {[
          ['Calls', report.calls.total],
          ['Answered', report.calls.answered],
          ['Missed', report.calls.missed],
          ['Form requests', report.formLeads]
        ].map(([label, value]) => (
          <Card key={String(label)}>
            <CardHeader>
              <CardTitle>{label}</CardTitle>
            </CardHeader>
            <CardContent className='text-3xl font-semibold'>{value}</CardContent>
          </Card>
        ))}
      </div>
      <div className='mt-4 grid gap-4 md:grid-cols-2'>
        <Card>
          <CardHeader>
            <CardTitle>Estimated value (estimate)</CardTitle>
          </CardHeader>
          <CardContent>
            <p className='text-2xl font-semibold'>About {money(report.estimate.valueCents)}</p>
            <p className='text-sm text-muted-foreground'>
              {report.estimate.basis}. An estimate, not money earned.
            </p>
            {report.renter && (
              <p className='mt-2'>
                {report.renter.name} pays {money(report.renter.monthlyFeeCents)} a month.
              </p>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Keywords</CardTitle>
          </CardHeader>
          <CardContent>
            {report.topKeywords.length ? (
              <ul className='space-y-1'>
                {report.topKeywords.map((k) => (
                  <li key={`${k.keyword}|${k.location}`}>
                    {k.keyword}
                    <span className='text-muted-foreground'>
                      {' · '}
                      {k.position ? `position ${k.position}` : 'not in the top 100'}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p>No rank checks this month. Add checks on the SEO screen.</p>
            )}
          </CardContent>
        </Card>
      </div>
      <Card className='mt-4'>
        <CardHeader>
          <CardTitle>Receptionist and tracking number</CardTitle>
        </CardHeader>
        <CardContent>
          <p>
            Stack: {STACK_LABELS[site.receptionist.stack]}.{' '}
            {site.receptionist.enabled ? 'On' : 'Off'} (stub).
          </p>
          <p>
            Tracking number:{' '}
            {site.tracking.status === 'provisioned' ? 'live' : 'placeholder, no real calls yet'}.
          </p>
        </CardContent>
      </Card>
      <p className='mt-4 flex gap-4'>
        <a className='underline' href={link('html')}>
          Open the proof report
        </a>
        <a className='underline' href={link('csv')}>
          Download CSV
        </a>
      </p>
    </PageContainer>
  );
}
