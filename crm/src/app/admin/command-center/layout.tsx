import './command-center.css';
import { AreaLayout } from '@/components/layout/area-layout';
import { LookScope } from '@/components/layout/look-scope';
import { commandCenterArea } from '@/config/area-nav';
import { commandCenterCaller } from './caller';

export default async function CommandCenterLayout({ children }: { children: React.ReactNode }) {
  await commandCenterCaller();
  return (
    <>
      <LookScope />
      <AreaLayout area={commandCenterArea}>{children}</AreaLayout>
    </>
  );
}
