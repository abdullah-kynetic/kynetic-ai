import { AreaLayout } from '@/components/layout/area-layout';
import { clientSettingsArea } from '@/config/area-nav';
import { shopOpsEnabled } from '../shop/_lib/context';

export default async function ClientSettingsAreaLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return <AreaLayout area={clientSettingsArea(await shopOpsEnabled())}>{children}</AreaLayout>;
}
