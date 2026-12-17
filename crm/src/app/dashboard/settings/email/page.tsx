import {
  DomainsNoPermission,
  DomainsSection,
  HealthCard,
  type HealthView
} from '@/components/email/sending-settings';
import { getDeliverability, listSendingDomains } from '@/server/email';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SettingsPage } from '../settings-page';
import { addDomainAction, checkDomainAction, saveSenderAction } from './actions';
import { emailSettingsContext } from './context';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Email sending',
  robots: { index: false, follow: false }
};

// SPEC-6-01 section 10 (Settings > Email sending) and SPEC-6-06 section 10 (the health card).

const TITLE = 'Email sending';
const DESCRIPTION =
  'The domains your email comes from, and how well your marketing email is landing.';

export default async function EmailSendingPage({
  searchParams
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const [query, page] = await Promise.all([searchParams, emailSettingsContext()]);
  if (page.kind === 'signed_out') redirect('/sign-in');
  if (page.kind === 'no_client')
    return (
      <SettingsPage pageTitle={TITLE} access={false}>
        {null}
      </SettingsPage>
    );
  if (page.kind === 'no_permission')
    return (
      <SettingsPage pageTitle={TITLE} pageDescription={DESCRIPTION}>
        <DomainsNoPermission />
      </SettingsPage>
    );

  const rows = await listSendingDomains(page.ctx);
  let health: HealthView;
  if (!page.marketingOn) health = { kind: 'off' };
  else {
    try {
      const d = await getDeliverability(page.ctx, 'marketing');
      health = { kind: 'ok', ...d };
    } catch {
      health = { kind: 'error' };
    }
  }

  return (
    <SettingsPage pageTitle={TITLE} pageDescription={DESCRIPTION}>
      <DomainsSection
        view={{
          rows,
          canEdit: true,
          marketingOn: page.marketingOn,
          flagOn: page.flagOn,
          isStaff: page.ctx.role === 'admin',
          error: query.error?.slice(0, 300),
          saved: query.saved?.slice(0, 200)
        }}
        actions={{ add: addDomainAction, check: checkDomainAction, saveSender: saveSenderAction }}
      />
      <HealthCard view={health} />
    </SettingsPage>
  );
}
