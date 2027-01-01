import { headers } from 'next/headers';
import Link from 'next/link';
import { forbidden } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { StatusPill } from '@/components/ui/status-pill';
import { decideAdminAccess } from '@/server/admin';
import {
  HEALTH_LABEL,
  listPlatformTenants,
  platformCopy,
  platformFiltersSchema,
  type PlatformTenantCard
} from '@/server/platform';
import { isViewingAs } from '../../view-as-guard';
import { bytesLabel, dollars, healthTone, known } from './format';

export const dynamic = 'force-dynamic';

// SPEC-7-08 section 10: one card per client with health, usage against caps, last backup and the
// outbound state. Kynetic staff only (admin and VA); a view-as session sees the no-permission state.

function Card({ card }: { card: PlatformTenantCard }) {
  const cost = card.usage;
  return (
    <li className='rounded-lg border p-4'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h2 className='text-base font-medium'>
          <Link className='underline tap-target' href={`/admin/clients/health/${card.tenantId}`}>
            {card.name}
          </Link>
        </h2>
        <StatusPill tone={healthTone[card.health.tone]}>
          {HEALTH_LABEL[card.health.tone]}
        </StatusPill>
      </div>
      <p className='text-muted-foreground text-sm'>
        {card.slug} · {card.status} · {card.plan}
      </p>
      <dl className='mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2'>
        <dt className='text-muted-foreground'>Spend this month</dt>
        <dd>
          {known(cost.costCents, dollars)} of {known(cost.capCents, dollars)}
        </dd>
        <dt className='text-muted-foreground'>AI spend</dt>
        <dd>
          {known(cost.llmCostCents, dollars)} of {known(cost.llmCapCents, dollars)}
        </dd>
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
            (s) => `${bytesLabel(s.approxBytes)} on ${s.takenAt.slice(0, 10)}`
          )}
        </dd>
      </dl>
      {card.health.reasons.length > 0 && (
        <ul className='text-muted-foreground mt-2 list-disc pl-5 text-sm'>
          {card.health.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default async function PlatformHealthPage({
  searchParams
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const parsed = platformFiltersSchema.safeParse(await searchParams);
  const filters = parsed.success ? parsed.data : {};
  let cards: PlatformTenantCard[] | null = null;
  try {
    cards = await listPlatformTenants({ userId: access.user.id, role: access.role }, filters);
  } catch {
    cards = null;
  }
  return (
    <div className='grid gap-4'>
      <PageHeader title='Client health' description={platformCopy('success')} />
      <form className='flex flex-wrap items-end gap-3' method='get'>
        <label className='grid gap-1 text-sm'>
          Status
          <select
            className='min-h-11 rounded border px-3'
            name='status'
            defaultValue={filters.status ?? ''}
          >
            <option value=''>Any</option>
            <option value='onboarding'>Onboarding</option>
            <option value='active'>Active</option>
            <option value='suspended'>Suspended</option>
            <option value='offboarded'>Offboarded</option>
          </select>
        </label>
        <label className='grid gap-1 text-sm'>
          Health
          <select
            className='min-h-11 rounded border px-3'
            name='health'
            defaultValue={filters.health ?? ''}
          >
            <option value=''>Any</option>
            <option value='red'>Needs attention</option>
            <option value='amber'>Watch</option>
            <option value='green'>Healthy</option>
            <option value='unknown'>Unknown</option>
          </select>
        </label>
        <label className='grid gap-1 text-sm'>
          Over cap
          <select
            className='min-h-11 rounded border px-3'
            name='overCap'
            defaultValue={filters.overCap ?? ''}
          >
            <option value=''>Any</option>
            <option value='true'>Yes</option>
            <option value='false'>No</option>
          </select>
        </label>
        <button className='min-h-11 rounded border px-3' type='submit'>
          Filter
        </button>
      </form>
      {cards === null ? (
        <p role='alert'>{platformCopy('error')}</p>
      ) : cards.length === 0 ? (
        <p>{platformCopy('empty')}</p>
      ) : (
        <ul className='grid gap-3 md:grid-cols-2'>
          {cards.map((card) => (
            <Card key={card.tenantId} card={card} />
          ))}
        </ul>
      )}
    </div>
  );
}
