import { eq } from 'drizzle-orm';
import { estimateReminderSettings } from '../db/schema';
import type { Tx } from '../db/client';

/** True when this tenant has estimate reminders on and the service is one of its estimate-visit services. */
export async function estimateCovers(tx: Tx, serviceId: string | null): Promise<boolean> {
  if (!serviceId) return false;
  const [s] = await tx
    .select({
      enabled: estimateReminderSettings.enabled,
      ids: estimateReminderSettings.serviceIds
    })
    .from(estimateReminderSettings)
    .limit(1);
  return !!s?.enabled && s.ids.includes(serviceId);
}
