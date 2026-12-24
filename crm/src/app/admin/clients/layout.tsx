import { AreaLayout } from '@/components/layout/area-layout';
import { LookScope } from '@/components/layout/look-scope';
import { adminAreas } from '@/config/area-nav';

export default function ClientsAreaLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LookScope />
      <AreaLayout area={adminAreas[1]!}>{children}</AreaLayout>
    </>
  );
}
