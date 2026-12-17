import { headers } from 'next/headers';
import Link from 'next/link';
import { forbidden, notFound } from 'next/navigation';
import { PageHeader } from '@/components/layout/page-header';
import { StatusPill } from '@/components/ui/status-pill';
import { decideAdminAccess } from '@/server/admin';
import { AppError } from '@/server/errors';
import { getEnv } from '@/server/env';
import {
  deletionChecks,
  getPlatformTenant,
  HEALTH_LABEL,
  listDeletionRequests,
  type DeletionChecks,
  type DeletionRequest,
  type PlatformTenantDetail
} from '@/server/platform';
import { isViewingAs } from '../../../view-as-guard';
import { bytesLabel, dollars, healthTone, known } from '../format';
import {
  cancelDeletionAction,
  requestDeletionAction,
  resumeDeletionAction,
  setSuspendedAction
} from './actions';

export const dynamic = 'force-dynamic';

const doneCopy: Record<string, string> = {
  suspended: 'The client is suspended. Calls and texts stop and their team can only read.',
  resumed: 'The client is back to their earlier status.',
  same: 'Nothing changed. The client was already in that state.',
  delete_requested:
    'Deletion is queued. It runs one step at a time; this page shows where it stands.',
  delete_cancelled: 'The deletion request is cancelled. Nothing was deleted.',
  delete_resumed: 'The deletion carries on from the step where it stopped.'
};
const errorCopy: Record<string, string> = {
  slug: 'Type the client slug exactly. Nothing was changed.',
  offboarded: 'This client is offboarded, so suspend and resume are closed. Nothing was changed.',
  missing: 'This client could not be found. Nothing was changed.',
  failed: 'Could not save this. Nothing was changed.',
  delete_typed: 'Type the slug and the phrase DELETE and the slug exactly. Nothing was deleted.',
  delete_rate: 'Two deletion requests a day is the limit. Try again tomorrow.',
  delete_FLAG_OFF: 'Deletion is switched off. Nothing was deleted.',
  delete_PROTECTED: 'This client is protected and can never be deleted.',
  delete_LEGAL_HOLD: 'This client is on legal hold. Nothing was deleted.',
  delete_NOT_OFFBOARDED: 'Offboard the client first. Nothing was deleted.',
  delete_DUE_DATE_NOT_REACHED: 'The deletion date has not come yet. Nothing was deleted.',
  delete_RECORDINGS_WAIVER_MISSING:
    'Add the note on the client confirming they do not need their recordings and transcripts.',
  delete_NO_GOOD_BACKUP: 'There is no good backup since offboarding. Nothing was deleted.',
  delete_EXPORT_NOT_DOWNLOADED: 'The client export has not been downloaded. Nothing was deleted.',
  delete_ACTIVE_JOBS:
    'Jobs for this client are still queued or running. Try again when they finish.',
  delete_OPEN_REQUEST: 'A deletion request is already open for this client.',
  delete_ALREADY_RUNNING: 'The deletion has started, so it can no longer be cancelled.',
  delete_NOT_FAILED: 'Only a stopped deletion can be resumed.'
};

const CHECK_LABELS: [keyof Omit<DeletionChecks, 'lastGoodBackupAt'>, string][] = [
  ['NOT_PROTECTED', 'Not a protected client'],
  ['NO_LEGAL_HOLD', 'No legal hold'],
  ['OFFBOARDED', 'Offboarded'],
  ['DUE_DATE_REACHED', 'Deletion date reached'],
  ['GOOD_BACKUP', 'Good backup since offboarding'],
  ['EXPORT_DOWNLOADED', 'Client export downloaded']
];

const REQUEST_STATUS: Record<string, string> = {
  requested: 'Queued',
  running: 'Running',
  done: 'Deleted',
  failed: 'Stopped',
  cancelled: 'Cancelled'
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
  const staff = { userId: access.user.id, role: access.role };
  let checks: DeletionChecks | null = null;
  let requests: DeletionRequest[] | null = null;
  if (card.offboardedAt) {
    [checks, requests] = await Promise.all([
      deletionChecks(staff, card.tenantId).catch(() => null),
      listDeletionRequests(staff, card.tenantId).catch(() => null)
    ]);
  }
  const deleteOn = getEnv().TENANT_DELETE_ENABLED;
  const openRequest = requests?.find((r) => r.status === 'requested' || r.status === 'running');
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
      {card.offboardedAt && (
        <section aria-labelledby='delete-heading' className='grid gap-3'>
          <h2 id='delete-heading' className='text-lg font-medium'>
            Delete client
          </h2>
          <p className='text-sm'>
            Deletion removes every record and file for this client, including call recordings and
            transcripts. It cannot be undone except by restoring the backup it names.
          </p>
          {checks === null ? (
            <p>Checks: unknown</p>
          ) : (
            <ul className='grid gap-1 text-sm' aria-label='Deletion checks'>
              {CHECK_LABELS.map(([key, label]) => (
                <li key={key}>
                  {checks[key] ? 'Met' : 'Not met'}: {label}
                </li>
              ))}
            </ul>
          )}
          {requests !== null && requests.length > 0 && (
            <ul className='divide-y rounded border text-sm' aria-label='Deletion requests'>
              {requests.map((r) => (
                <li key={r.id} className='flex flex-wrap items-center gap-3 p-3'>
                  <span>
                    {REQUEST_STATUS[r.status] ?? r.status} · asked {r.requestedAt.slice(0, 10)}
                    {r.errorCode ? ` · stopped with ${r.errorCode}` : ''}
                  </span>
                  {isAdmin && r.status === 'requested' && r.step === 0 && (
                    <form action={cancelDeletionAction.bind(null, card.tenantId, r.id)}>
                      <button className='min-h-11 rounded border px-3' type='submit'>
                        Cancel request
                      </button>
                    </form>
                  )}
                  {isAdmin && r.status === 'failed' && deleteOn && (
                    <form action={resumeDeletionAction.bind(null, card.tenantId, r.id)}>
                      <button className='min-h-11 rounded border px-3' type='submit'>
                        Resume deletion
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {isAdmin && !deleteOn && <p className='text-sm'>Deletion is switched off.</p>}
          {isAdmin && deleteOn && !openRequest && (
            <form
              action={requestDeletionAction.bind(null, card.tenantId)}
              className='grid max-w-md gap-3'
            >
              <label className='grid gap-1'>
                Recordings note
                <textarea
                  className='min-h-24 rounded border px-3 py-2'
                  name='waiverNote'
                  required
                  maxLength={500}
                  aria-describedby='waiver-help'
                />
              </label>
              <p id='waiver-help' className='text-muted-foreground text-sm'>
                Who confirmed, when, and how, that the client does not need their recordings and
                transcripts.
              </p>
              <label className='grid gap-1'>
                Client slug
                <input
                  className='min-h-11 rounded border px-3'
                  name='slug'
                  required
                  autoComplete='off'
                />
              </label>
              <label className='grid gap-1'>
                Type DELETE {card.slug}
                <input
                  className='min-h-11 rounded border px-3'
                  name='phrase'
                  required
                  autoComplete='off'
                />
              </label>
              <button className='min-h-11 rounded border px-3' type='submit'>
                Delete client
              </button>
            </form>
          )}
        </section>
      )}
    </div>
  );
}
