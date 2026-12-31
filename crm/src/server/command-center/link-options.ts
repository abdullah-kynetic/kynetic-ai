import { and, desc, isNull } from 'drizzle-orm';
import { listAdminTenantOverview } from '../admin/overview';
import type { StaffCaller } from '../admin/users';
import { inAgency } from '../agency';
import type { Db } from '../db/client';
import { contacts } from '../db/schema';
import { DEMO_CLIENT_PROFILES } from '../db/seed/demo-client-profiles';

const demoSlugs = new Set(DEMO_CLIENT_PROFILES.map((p) => p.slug));

export type LinkOption = { kind: 'client' | 'lead'; id: string; label: string };

/** Clients and recent leads a task can be linked to. Read only, newest leads first, capped. */
export async function loadLinkOptions(
  caller: StaffCaller,
  opts: { db?: Db } = {}
): Promise<LinkOption[]> {
  const [overview, leads] = await Promise.all([
    listAdminTenantOverview({ userId: caller.id, role: 'admin' }, { db: opts.db }),
    inAgency(
      caller,
      (tx) =>
        tx
          .select({ id: contacts.id, first: contacts.firstName, last: contacts.lastName })
          .from(contacts)
          .where(and(isNull(contacts.deletedAt)))
          .orderBy(desc(contacts.createdAt))
          .limit(150),
      { db: opts.db }
    )
  ]);
  return [
    ...overview
      .filter((r) => !demoSlugs.has(r.slug))
      .map((r) => ({ kind: 'client' as const, id: r.tenantId, label: r.name.slice(0, 120) })),
    ...leads.map((l) => ({
      kind: 'lead' as const,
      id: l.id,
      label: `${l.first} ${l.last ?? ''}`.trim().slice(0, 120) || 'Unnamed lead'
    }))
  ];
}
