import { DomainsLoading, HealthCard } from '@/components/email/sending-settings';
import { SettingsPage } from '../settings-page';

export default function Loading() {
  return (
    <SettingsPage pageTitle='Email sending'>
      <DomainsLoading />
      <HealthCard view={{ kind: 'loading' }} />
    </SettingsPage>
  );
}
