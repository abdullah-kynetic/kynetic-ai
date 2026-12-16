/* oxlint-disable jsx-a11y/no-noninteractive-tabindex -- scrollable payload regions must be keyboard focusable (WCAG 2.1.1) */
import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { buttonVariants } from '@/components/ui/button';
import { RunStatus, formatDuration } from '@/components/runs/run-status';
import { CopyJson } from '@/components/runs/copy-json';
import { decideAdminAccess } from '@/server/admin';
import { getRun } from '@/server/runs-admin';

export const metadata = { title: 'Run' };
export const dynamic = 'force-dynamic';

const when = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'medium'
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function Json({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined) return null;
  return (
    <div>
      <h4 className='text-xs font-medium'>{label}</h4>
      {/* tabIndex lets keyboard users scroll long payloads (WCAG 2.1.1) */}
      <pre tabIndex={0} className='bg-secondary max-h-72 overflow-auto rounded-md p-2 text-xs'>
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

export default async function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const detail = await getRun({ userId: access.user.id, role: access.role }, id);
  if (!detail) notFound();
  const { run, steps, links, children, siblings } = detail;

  return (
    <PageContainer
      pageTitle={run.kind}
      pageDescription={`${run.tenantName} · started ${when.format(new Date(run.startedAt))}`}
    >
      <div className='mb-4 flex flex-wrap items-center gap-3'>
        <Link href='/admin/runs' className={buttonVariants({ variant: 'outline' })}>
          Back to runs
        </Link>
        <CopyJson value={detail} />
      </div>
      <dl className='mb-6 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4'>
        <div>
          <dt className='text-muted-foreground'>Status</dt>
          <dd>
            <RunStatus status={run.status} />
          </dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>Duration</dt>
          <dd>{formatDuration(run.durationMs)}</dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>Source</dt>
          <dd>{run.source}</dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>Cost</dt>
          <dd>
            {(run.costCents / 100).toLocaleString('en-US', {
              style: 'currency',
              currency: 'USD'
            })}
          </dd>
        </div>
        <div className='sm:col-span-2'>
          <dt className='text-muted-foreground'>Correlation id</dt>
          <dd className='break-all'>
            <Link className='underline' href={`/admin/runs?q=${run.correlationId}`}>
              {run.correlationId}
            </Link>
          </dd>
        </div>
        <div>
          <dt className='text-muted-foreground'>Attempt</dt>
          <dd>{run.attempt}</dd>
        </div>
      </dl>
      {run.error && (
        <p role='alert' className='text-destructive mb-6 text-sm'>
          Error: {run.error}
        </p>
      )}

      <section aria-labelledby='steps-heading' className='mb-8'>
        <h2 id='steps-heading' className='mb-3 text-lg font-medium'>
          Steps
        </h2>
        {steps.length === 0 ? (
          <p className='text-muted-foreground text-sm'>No steps were recorded.</p>
        ) : (
          <ol className='flex flex-col gap-2'>
            {steps.map((s) => (
              <li key={s.id} className='rounded-md border'>
                <details>
                  <summary className='flex min-h-11 cursor-pointer flex-wrap items-center gap-3 px-3 py-2 text-sm'>
                    <span className='font-medium'>
                      {s.seq}. {s.name}
                    </span>
                    <RunStatus status={s.status} />
                    {s.attempt > 1 && (
                      <span className='text-muted-foreground text-xs'>attempt {s.attempt}</span>
                    )}
                  </summary>
                  <div className='flex flex-col gap-3 border-t p-3'>
                    {s.payloadDropped && (
                      <p className='text-muted-foreground text-sm'>
                        Details removed after 30 days. Status, timing and cost are kept.
                      </p>
                    )}
                    {s.error && <p className='text-destructive text-sm'>Error: {s.error}</p>}
                    <Json label='Input' value={s.input} />
                    <Json label='Output' value={s.output} />
                  </div>
                </details>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section aria-labelledby='links-heading' className='mb-8'>
        <h2 id='links-heading' className='mb-3 text-lg font-medium'>
          Linked records
        </h2>
        {links.length === 0 ? (
          <p className='text-muted-foreground text-sm'>Nothing linked.</p>
        ) : (
          <ul className='text-sm'>
            {links.map((l) => (
              <li key={`${l.entityType}${l.entityId}${l.relation}`}>
                {l.relation} {l.entityType} <code>{l.entityId}</code>
              </li>
            ))}
          </ul>
        )}
      </section>

      {[
        ['Child runs', children],
        ['Other runs from the same event', siblings]
      ].map(([title, list]) => {
        const items = list as { id: string; kind: string; status: string }[];
        if (items.length === 0) return null;
        return (
          <section key={title as string} className='mb-8' aria-label={title as string}>
            <h2 className='mb-3 text-lg font-medium'>{title as string}</h2>
            <ul className='flex flex-col gap-1 text-sm'>
              {items.map((c) => (
                <li key={c.id} className='flex items-center gap-3'>
                  <Link
                    href={`/admin/runs/${c.id}`}
                    className='inline-flex min-h-11 items-center underline'
                  >
                    {c.kind}
                  </Link>
                  <RunStatus status={c.status} />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </PageContainer>
  );
}
