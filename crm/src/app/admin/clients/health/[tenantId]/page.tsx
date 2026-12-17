import { headers } from 'next/headers';
import Link from 'next/link';
import { forbidden, notFound } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { StatusPill } from '@/components/ui/status-pill';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import { getPlatformTenant, HEALTH_LABEL, type PlatformTenantDetail } from '@/server/platform';
import { isViewingAs } from '../../../view-as-guard';
import { bytesLabel, dollars, healthTone, known } from '../format';
import { setSuspendedAction } from './actions';

export const dynamic = 'force-dynamic';

const doneCopy: Record<string, string> = {
  suspended: 'The client is suspended. Calls and texts stop and their team can only read.',
  resumed: 'The client is back to their earlier status.',
  same: 'Nothing changed. The client was already in that state.'
};
const errorCopy: Record<string, string> = {
  slug: 'Type the client slug exactly. Nothing was changed.',
  offboarded: 'This client is offboarded, so suspend and resume are closed. Nothing was changed.',
  missing: 'This client could not be found. Nothing was changed.',
  failed: 'Could not save this. Nothing was changed.'
};

export default async function PlatformClientPage({
  params,
  searchParams
}: {
  params: Promise<{ tenantId: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const [{ tenantId }, query] = await Promise.all([params, searchParams]);
  let card: PlatformTenantDetail;
  try {
    card = await getPlatformTenant({ userId: access.user.id, role: access.role }, tenantId);
  } catch (error) {
    if (error instanceof AppError && error.code === 'NOT_FOUND') notFound();
    throw error;
  }
  const isAdmin = access.role === 'admin';
  const suspended = card.status === 'suspended';
  return (
    <div className='grid gap-4'>
      <p>
        <Link className='underline' href='/admin/clients/health'>
          Back to client health
        </Link>
      </p>
      <PageHeader
        title={card.name}
        description={`${card.slug} · ${card.status} · ${card.plan}`}
        actions={
          <StatusPill tone={healthTone[card.health.tone]}>
            {HEALTH_LABEL[card.health.tone]}
          </StatusPill>
        }
      />
      {query.done && doneCopy[query.done] && <p role='status'>{doneCopy[query.done]}</p>}
      {query.error && errorCopy[query.error] && <p role='alert'>{errorCopy[query.error]}</p>}
      <dl className='grid max-w-2xl grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2'>
        <dt className='text-muted-foreground'>Spend this month</dt>
        <dd>
          {known(card.usage.costCents, dollars)} of {known(card.usage.capCents, dollars)}
        </dd>
        <dt className='text-muted-foreground'>AI spend</dt>
        <dd>
          {known(card.usage.llmCostCents, dollars)} of {known(card.usage.llmCapCents, dollars)}
        </dd>
        <dt className='text-muted-foreground'>Modules</dt>
        <dd>{card.modules.length ? card.modules.join(', ') : 'None'}</dd>
        <dt className='text-muted-foreground'>Last good backup</dt>
        <dd>{known(card.lastGoodBackupAt, (v) => v.slice(0, 16).replace('T', ' '))}</dd>
        <dt className='text-muted-foreground'>Outbound</dt>
        <dd>{known(card.outbound.killSwitch, (v) => (v ? 'Stopped' : 'Allowed'))}</dd>
        <dt className='text-muted-foreground'>Failed jobs, 24h</dt>
        <dd>{known(card.failedJobs24h, String)}</dd>
        <dt className='text-muted-foreground'>Failed webhooks, 24h</dt>
        <dd>{known(card.failedWebhooks24h, String)}</dd>
        <dt className='text-muted-foreground'>Database size</dt>
        <dd>
          {known(
            card.lastSnapshot,
            (s) => `${bytesLabel(s.approxBytes)}, ${s.rows} rows on ${s.takenAt.slice(0, 10)}`
          )}
        </dd>
        <dt className='text-muted-foreground'>File storage</dt>
        <dd>{known(card.lastSnapshot?.storageBytes, bytesLabel)}</dd>
        <dt className='text-muted-foreground'>Offboarded</dt>
        <dd>{card.offboardedAt ? card.offboardedAt.slice(0, 10) : 'No'}</dd>
        <dt className='text-muted-foreground'>Deletion due</dt>
        <dd>{card.deletionDueOn ?? 'Not set'}</dd>
        <dt className='text-muted-foreground'>Legal hold</dt>
        <dd>{card.legalHoldAt ? `Since ${card.legalHoldAt.slice(0, 10)}` : 'No'}</dd>
      </dl>
      {card.health.reasons.length > 0 && (
        <section aria-labelledby='reasons-heading'>
          <h2 id='reasons-heading' className='text-lg font-medium'>
            Why this health
          </h2>
          <ul className='list-disc pl-5 text-sm'>
            {card.health.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby='hosts-heading'>
        <h2 id='hosts-heading' className='text-lg font-medium'>
          Web addresses
        </h2>
        {card.hostList === null ? (
          <p>unknown</p>
        ) : card.hostList.length === 0 ? (
          <p>No custom web addresses.</p>
        ) : (
          <ul className='divide-y rounded border'>
            {card.hostList.map((host) => (
              <li key={host.hostname} className='p-3 text-sm'>
                {host.hostname} · {host.status}
                {host.isCanonical ? ' · main address' : ''}
              </li>
            ))}
          </ul>
        )}
      </section>
      {isAdmin && !card.offboardedAt && (
        <section aria-labelledby='suspend-heading'>
          <h2 id='suspend-heading' className='text-lg font-medium'>
            {suspended ? 'Resume client' : 'Suspend client'}
          </h2>
          <p className='text-sm'>
            {suspended
              ? 'Puts the client back to their earlier status.'
              : 'Stops calls and texts and makes their portal read-only. Nothing is deleted.'}{' '}
            Type the slug {card.slug} to confirm.
          </p>
          <form
            action={setSuspendedAction.bind(null, card.tenantId, !suspended)}
            className='mt-3 grid max-w-md gap-3'
          >
            <label className='grid gap-1'>
              Client slug
              <input
                className='min-h-11 rounded border px-3'
                name='slug'
                required
                autoComplete='off'
              />
            </label>
            <button className='min-h-11 rounded border px-3' type='submit'>
              {suspended ? 'Resume client' : 'Suspend client'}
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
