import { AreaLayout } from '@/components/layout/area-layout';
import { settingsArea } from './_lib/tabs';

export default async function ClientSettingsAreaLayout({
  children
}: {
  children: React.ReactNode;
}) {
  return <AreaLayout area={await settingsArea()}>{children}</AreaLayout>;
}
