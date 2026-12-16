import { redirect } from 'next/navigation';
import { SHOP_CONNECTIONS_HREF } from '@/config/area-nav';

/** The old Connections address. The list now lives under Settings. */
export default function ConnectionsRedirect() {
  redirect(SHOP_CONNECTIONS_HREF);
}
