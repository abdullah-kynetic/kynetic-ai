import { and, eq, gte, isNull, ne } from 'drizzle-orm';
import type { StaffCaller } from '../admin/users';
import { listAdminTenantOverview } from '../admin/overview';
import { defaultLifecycleStage, listClientLifecycle } from '../admin/client-lifecycle';
import type { Db } from '../db/client';
import {
  agencyCallAttempts,
  appointments,
  services,
  agencyContracts,
  agencyDealTerms,
  agencyRevenueEntries,
  deals,
  pipelineStages
} from '../db/schema';
import { DEMO_CLIENT_PROFILES } from '../db/seed/demo-client-profiles';
import { AUDIT_SERVICE_SLUG } from './audit-booked';
import { inAgency } from './index';
import { computeAgencyKpis, type AgencyKpis } from './today-kpis';

const demoSlugs = new Set(DEMO_CLIENT_PROFILES.map((profile) => profile.slug));

/** Reads the agency workspace and returns the seven Today numbers. Read-only. */
export async function loadAgencyKpis(
  caller: StaffCaller,
  opts: { db?: Db; now?: Date } = {}
): Promise<AgencyKpis> {
  const now = opts.now ?? new Date();
  const ctx = { userId: caller.id, role: 'admin' as const };
  const [overview, saved] = await Promise.all([
    listAdminTenantOverview(ctx, { db: opts.db }),
    listClientLifecycle(ctx, { db: opts.db })
  ]);
  const atRiskClients = overview.filter(
    (row) =>
      (saved.get(row.tenantId) ??
        defaultLifecycleStage({
          status: row.status,
          isDemo: demoSlugs.has(row.slug),
          healthTone: row.healthTone
        })) === 'at_risk'
  ).length;
  const since = new Date(now.getTime() - 8 * 86_400_000).toISOString();
  const data = await inAgency(
    caller,
    async (tx) => ({
      contracts: await tx
        .select({ status: agencyContracts.status, signedOn: agencyContracts.signedOn })
        .from(agencyContracts)
        .where(eq(agencyContracts.status, 'signed')),
      calls: await tx
        .select({ outcome: agencyCallAttempts.outcome, loggedAt: agencyCallAttempts.loggedAt })
        .from(agencyCallAttempts)
        .where(gte(agencyCallAttempts.loggedAt, since)),
      auditBookings: await tx
        .select({ createdAt: appointments.createdAt })
        .from(appointments)
        .innerJoin(services, eq(services.id, appointments.serviceId))
        .where(
          and(
            eq(services.slug, AUDIT_SERVICE_SLUG),
            ne(appointments.status, 'cancelled'),
            gte(appointments.createdAt, since)
          )
        ),
      deals: await tx
        .select({ dealId: deals.id, stageName: pipelineStages.name })
        .from(deals)
        .innerJoin(pipelineStages, eq(pipelineStages.id, deals.stageId))
        .where(isNull(deals.deletedAt)),
      terms: await tx
        .select({ dealId: agencyDealTerms.dealId, monthlyCents: agencyDealTerms.monthlyCents })
        .from(agencyDealTerms),
      revenue: await tx
        .select({
          receivedOn: agencyRevenueEntries.receivedOn,
          cents: agencyRevenueEntries.amountCents
        })
        .from(agencyRevenueEntries)
        .where(and(isNull(agencyRevenueEntries.deletedAt)))
    }),
    { db: opts.db }
  );
  return computeAgencyKpis({ now, atRiskClients, ...data });
}
