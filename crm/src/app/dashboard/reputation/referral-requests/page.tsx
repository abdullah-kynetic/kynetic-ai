import { PortalPageContainer as PageContainer } from '@/components/layout/page-container';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/states';
import { ForbiddenError } from '@/server/auth';
import { ModuleDisabledError } from '@/server/modules';
import {
  listAudience,
  listReferralRequests,
  markableContacts,
  readReferralSettings
} from '@/server/referral-requests';
import { loadShellContext } from '@/server/shell';
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { RequestPanels } from './request-panels';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Referral requests',
  robots: { index: false, follow: false }
};

const WHY: Record<string, string> = {
  removed_from_audience: 'Removed from the list',
  opted_out: 'Opted out',
  consent_revoked: 'Consent withdrawn',
  internal_dnc: 'On the do-not-contact list',
  no_consent: 'No consent on file',
  no_address: 'No phone or email'
};
const TONE = {
  queued: 'info',
  sent: 'success',
  completed: 'success',
  cancelled: 'warning'
} as const;

export default async function ReferralRequestsPage() {
  const [cookieStore, requestHeaders] = await Promise.all([cookies(), headers()]);
  const shell = await loadShellContext(requestHeaders, cookieStore.get('tenant_id')?.value);
  if (!shell) redirect('/sign-in');
  const tenant = shell.tenant;
  if (!tenant) {
    return (
      <PageContainer pageTitle='Referral requests' access={false}>
        {null}
      </PageContainer>
    );
  }
  const ctx = { tenantId: tenant.id, userId: shell.user.id, role: shell.role };
  let data;
  try {
    const [requests, audience, contacts, settings] = await Promise.all([
      listReferralRequests(ctx),
      listAudience(ctx),
      markableContacts(ctx),
      readReferralSettings(ctx)
    ]);
    data = { requests, audience, contacts, settings };
  } catch (err) {
    if (err instanceof ModuleDisabledError || err instanceof ForbiddenError) {
      return (
        <PageContainer pageTitle='Referral requests' access={false}>
          {null}
        </PageContainer>
      );
    }
    throw err;
  }

  return (
    <PageContainer
      pageTitle='Referral requests'
      pageDescription='Ask a few happy past customers if they know someone who needs help'
    >
      {!data.requests.flagOn && (
        <p role='status' className='bg-muted mb-4 rounded-lg border p-3 text-sm'>
          Sending is switched off for this account, so requests wait in the queue. Nothing goes out
          until it is turned on.
        </p>
      )}
      <RequestPanels audience={data.audience} contacts={data.contacts} settings={data.settings} />
      <h2 className='mt-8 text-lg font-medium'>Requests</h2>
      <div className='mt-3'>
        {!data.requests.rows.length ? (
          <EmptyState
            title='No referral requests yet'
            description='Mark a happy past customer, then ask.'
          />
        ) : (
          <ul className='flex flex-col gap-2'>
            {data.requests.rows.map((r) => (
              <li
                key={r.id}
                className='bg-card flex items-center justify-between gap-2 rounded-lg border p-3'
              >
                <span>
                  <span className='font-medium'>{r.contactName}</span>
                  <span className='text-muted-foreground block text-xs'>
                    {r.channel === 'sms' ? 'Text' : 'Email'}
                    {r.cancelReason ? ` · ${WHY[r.cancelReason] ?? r.cancelReason}` : ''}
                  </span>
                </span>
                <Badge variant={TONE[r.status as keyof typeof TONE] ?? 'neutral'}>{r.status}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageContainer>
  );
}
