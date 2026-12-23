import type { Tx } from '../db/client';
import { getSeoOverview } from '../seo';
import type { ServiceContext } from '../service-auth/authenticate';

// SPEC-SEO. Read only: the checklist, tracked keywords with their latest rank, listing checks and the
// monthly reports. Draft reports are included and say so in their status. Runs inside withServiceTenant.
export async function getServiceSeo(tx: Tx, svc: ServiceContext) {
  return getSeoOverview({ tenantId: svc.tenantId, role: 'system' }, { tx });
}
