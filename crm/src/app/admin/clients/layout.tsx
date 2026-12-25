import { AreaLayout } from '@/components/layout/area-layout';
import { LookScope } from '@/components/layout/look-scope';
import { adminAreas } from '@/config/area-nav';

export default function ClientsAreaLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <LookScope />
      <AreaLayout area={adminAreas[1]!} detailPattern='^/admin/clients/[0-9a-f-]{36}/?$'>
        {children}
      </AreaLayout>
    </>
  );
}
