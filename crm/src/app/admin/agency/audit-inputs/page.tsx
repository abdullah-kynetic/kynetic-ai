import Link from 'next/link';
import { headers } from 'next/headers';
import { forbidden, notFound } from 'next/navigation';
import PageContainer from '@/components/agency/page';
import { AgencySubmitButton as Button } from '@/components/agency/motion';
import { Label } from '@/components/ui/label';
import { AppError } from '@/server/errors';
import { ModuleDisabledError } from '@/server/modules';
import { decideAdminAccess } from '@/server/admin';
import { getAgencyWorkspace } from '@/server/agency';
import { listAuditInputVersions } from '@/server/agency/audit-inputs';
import { AgencyWorkspaceMissing } from '../workspace-missing';
import { isViewingAs } from '../../view-as-guard';
import { saveAuditInputsAction } from './actions';
export const dynamic = 'force-dynamic';

const FIELDS = [
  { name: 'newLeadsPerMonth', label: 'New inbound leads per month', step: '1' },
  {
    name: 'leadToJobRatePct',
    label: 'Leads that become jobs (%)',
    step: '0.01'
  },
  {
    name: 'missedCallsPerMonth',
    label: 'Missed inbound calls per month',
    step: '1'
  },
  { name: 'quotesPerMonth', label: 'Quotes sent per month', step: '1' },
  {
    name: 'quoteCloseRatePct',
    label: 'Quotes that become jobs (%)',
    step: '0.01'
  },
  {
    name: 'pastContacts',
    label: 'Contactable past leads and customers',
    step: '1'
  },
  {
    name: 'avgJobRevenueDollars',
    label: 'Average job revenue ($)',
    step: '0.01'
  },
  { name: 'locations', label: 'Number of locations', step: '1' }
] as const;

const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const usd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export default async function AuditInputsPage({
  searchParams
}: {
  searchParams: Promise<{
    dealId?: string;
    prospectId?: string;
    error?: string;
    saved?: string;
  }>;
}) {
  const access = await decideAdminAccess(await headers());
  if (access.kind !== 'ok' || access.role !== 'admin') forbidden();
  if (await isViewingAs(access.user)) forbidden();
  const caller = { id: access.user.id, kyneticRole: access.role };
  if (!(await getAgencyWorkspace(caller)))
    return <AgencyWorkspaceMissing pageTitle='Audit numbers' />;
  const q = await searchParams;
  const subject = q.dealId ? { dealId: q.dealId } : { prospectId: q.prospectId };
  const versions = await listAuditInputVersions(caller, subject).catch((error: unknown) => {
    if (error instanceof ModuleDisabledError) forbidden();
    if (error instanceof AppError && ['NOT_FOUND', 'VALIDATION_FAILED'].includes(error.code))
      notFound();
    throw error;
  });
  const latest = versions[0];
  const initial: Record<string, string | number> = latest
    ? {
        newLeadsPerMonth: latest.newLeadsPerMonth,
        leadToJobRatePct: latest.leadToJobRateBps / 100,
        missedCallsPerMonth: latest.missedCallsPerMonth,
        quotesPerMonth: latest.quotesPerMonth,
        quoteCloseRatePct: latest.quoteCloseRateBps / 100,
        pastContacts: latest.pastContacts,
        avgJobRevenueDollars: latest.avgJobRevenueCents / 100,
        locations: latest.locations
      }
    : { locations: 1 };
  return (
    <PageContainer
      pageTitle='Audit numbers'
      pageDescription='Numbers from the audit call. Each save is a new version; older versions stay.'
    >
      <Link href='/admin/prospecting' className='mb-4 inline-flex min-h-11 items-center underline'>
        Back to agency workspace
      </Link>
      <p className='agency-notice'>
        Internal only. Saving does not send anything and does not set a price.
      </p>
      {q.error && (
        <p role='alert' className='mb-4'>
          Some numbers are not valid. Rates are 0 to 100 percent, counts are whole numbers, and
          locations are 1 to 100.
        </p>
      )}
      {q.saved && (
        <p role='status' className='mb-4'>
          Saved as version {latest?.version}.
        </p>
      )}
      <form action={saveAuditInputsAction} className='mb-8 grid gap-4 sm:grid-cols-2'>
        <input type='hidden' name='dealId' value={q.dealId ?? ''} />
        <input type='hidden' name='prospectId' value={q.dealId ? '' : (q.prospectId ?? '')} />
        {FIELDS.map((f) => (
          <div key={f.name}>
            <Label htmlFor={f.name}>{f.label}</Label>
            <input
              id={f.name}
              name={f.name}
              type='number'
              inputMode='decimal'
              min='0'
              step={f.step}
              required
              defaultValue={initial[f.name] ?? ''}
              className='border-input bg-background block min-h-11 w-full rounded-[var(--radius-control)] border px-3'
            />
          </div>
        ))}
        <div className='flex items-center gap-3 sm:col-span-2'>
          <input
            id='founder'
            name='founder'
            type='checkbox'
            value='yes'
            defaultChecked={latest?.founder ?? false}
            className='size-5'
          />
          <Label htmlFor='founder'>Founder pricing</Label>
        </div>
        <div className='sm:col-span-2'>
          <Label htmlFor='note'>Note (optional)</Label>
          <textarea
            id='note'
            name='note'
            maxLength={500}
            rows={3}
            className='border-input bg-background block w-full rounded-[var(--radius-control)] border px-3 py-2'
          />
        </div>
        <div className='sm:col-span-2'>
          <Button type='submit'>{latest ? 'Save as a new version' : 'Save version 1'}</Button>
        </div>
      </form>
      <h2 className='mb-3 text-lg font-medium'>Saved versions</h2>
      {versions.length === 0 && <p className='text-muted-foreground'>Nothing saved yet.</p>}
      <ul className='space-y-3'>
        {versions.map((v) => (
          <li key={v.id} className='bg-card rounded-[var(--radius-card)] border p-4 sm:p-5'>
            <p className='font-medium'>
              Version {v.version} ·{' '}
              <time dateTime={v.createdAt}>{new Date(v.createdAt).toLocaleString('en-US')}</time>
              {v.founder ? ' · Founder pricing' : ''}
            </p>
            <p className='text-muted-foreground text-sm'>
              {v.newLeadsPerMonth} leads/mo, {pct(v.leadToJobRateBps)} to jobs ·{' '}
              {v.missedCallsPerMonth} missed calls/mo · {v.quotesPerMonth} quotes/mo,{' '}
              {pct(v.quoteCloseRateBps)} close · {v.pastContacts} past contacts ·{' '}
              {usd(v.avgJobRevenueCents)} per job · {v.locations}{' '}
              {v.locations === 1 ? 'location' : 'locations'}
            </p>
            {v.note && <p className='mt-1 text-sm'>{v.note}</p>}
          </li>
        ))}
      </ul>
    </PageContainer>
  );
}
