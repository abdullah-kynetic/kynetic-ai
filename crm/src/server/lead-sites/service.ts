import { randomUUID } from 'node:crypto';
import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { addSeoKeyword, buildSeoSummary } from '../seo';
import type { Actor } from '../auth/permissions';
import { audit } from '../audit';
import { recordActivity } from '../activity';
import { getDb, type Db } from '../db/client';
import { automations, calls, contacts, leadSites } from '../db/schema';
import { emitEvent } from '../events';
import { AppError, ValidationError } from '../errors';
import { onboardTenant } from '../admin/onboarding';
import { createContact } from '../contacts/service';
import { loadEnabledModules } from '../modules';
import { saveMissedCallSettings } from '../missed-call/service';
import { saveReceptionistSettings } from '../receptionist';
import { autoRequestReview, saveReviewSettings, REVIEW_SETTING_DEFAULTS } from '../reviews';
import { setAutomationEnabled } from '../automations';
import { writeRecipeSettings } from '../service-api/recipes';
import { withTenant, type PlatformContext, type TenantContextInput } from '../tenancy';
import { parseLeadSite, type LeadSiteConfig } from './config';
import type { LeadSiteCallEvent } from './calls';
import { outcomeFor, statusOfOutcome } from './calls';
import { planFlows } from './flows';
import { toPortalSettings } from './receptionist';
import { buildProofReport, type ProofReport } from './report';

// The database side of a lead site: create the tenant, switch the flows on in stub mode, record a
// tracking-number call, read the month for the proof report. Every step reuses the portal's own service
// (onboarding, recipes, missed-call, receptionist, reviews, SEO, calls). Nothing here sends.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const CALL_PROVIDER = 'lead_site_stub';
const MODULES = [
  'alex_core',
  'missed_call_textback',
  'quote_followup',
  'ai_receptionist',
  'seo'
] as const;

const ONE_DAY_HOURS = {
  days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const,
  open: '07:00',
  close: '19:00'
};

/** The slug of the generated site config, `rank-and-rent/sites/<slug>.json`, is also the tenant slug. */
export const slugOf = (c: Pick<LeadSiteConfig, 'siteConfigPath'>) =>
  c.siteConfigPath.replace(/^rank-and-rent\/sites\//, '').replace(/\.json$/, '');

export type CreateLeadSiteInput = { ownerEmail: string; site: unknown; isSample?: boolean };

/**
 * Creates the tenant (the same onboarding a client gets) and its lead_sites row in one transaction. The
 * owner invite is created but not sent; sending needs an admin's approval elsewhere. Allows only reserved
 * fake tracking numbers unless `allowRealNumbers` is set by a caller who has Abdullah's yes.
 */
export async function createLeadSite(
  ctx: PlatformContext,
  input: CreateLeadSiteInput,
  deps: { db?: Db; allowRealNumbers?: boolean } = {}
): Promise<{ tenantId: string; slug: string }> {
  const parsed = parseLeadSite(input.site, { allowRealNumbers: deps.allowRealNumbers });
  if (!parsed.ok)
    throw new ValidationError(
      Object.fromEntries(parsed.problems.map((p) => [p.path || 'site', [p.message]]))
    );
  const c = parsed.value;
  const mapped = toPortalSettings(c.receptionist, !!c.renter);
  if (!mapped.ok) throw new ValidationError(mapped.errors);
  const phone = c.tracking.numberE164 ?? '+15555550100';
  const res = await onboardTenant(
    ctx,
    {
      businessName: `${c.serviceLabel} ${c.town} Referrals`,
      slug: slugOf(c),
      ownerEmail: input.ownerEmail,
      phone,
      industry: 'general',
      timezone: c.timezone,
      hours: ONE_DAY_HOURS,
      plan: 'founding',
      modules: [...MODULES]
    },
    {
      db: deps.db,
      afterTenantCreated: async (tx) => {
        await tx.insert(leadSites).values({
          tenantId: sql`app_tenant_id()` as unknown as string,
          serviceSlug: c.serviceSlug,
          serviceLabel: c.serviceLabel,
          town: c.town,
          stateCode: c.state,
          siteConfigPath: c.siteConfigPath,
          trackingStatus: c.tracking.status,
          trackingNumberE164: c.tracking.numberE164,
          renterName: c.renter?.name ?? null,
          renterMonthlyFeeCents: c.renter?.monthlyFeeCents ?? null,
          avgJobValueCents: c.avgJobValueCents,
          assumedCloseRatePct: c.assumedCloseRatePct,
          allowedOrigins: c.allowedOrigins,
          receptionist: c.receptionist,
          receptionistStack: c.receptionist.stack,
          isSample: input.isSample ?? false,
          updatedBy: ctx.userId
        });
        await audit(tx, {
          action: 'lead_site.created',
          entity: 'lead_site',
          entityId: slugOf(c),
          after: {
            service: c.serviceSlug,
            town: c.town,
            tracking: c.tracking.status,
            renter: !!c.renter
          }
        });
      }
    }
  );
  return { tenantId: res.tenantId, slug: res.slug };
}

export type StoredLeadSite = LeadSiteConfig & { tenantId: string; isSample: boolean };

export async function getLeadSite(
  ctx: TenantContextInput,
  db?: Db
): Promise<StoredLeadSite | null> {
  return withTenant(
    ctx,
    async (tx) => {
      const [r] = await tx
        .select()
        .from(leadSites)
        .where(eq(leadSites.tenantId, ctx.tenantId))
        .limit(1);
      if (!r) return null;
      const tz = await tx.execute<{ timezone: string }>(
        sql`select timezone from tenants where id = ${ctx.tenantId}`
      );
      return {
        tenantId: r.tenantId,
        isSample: r.isSample,
        serviceSlug: r.serviceSlug,
        serviceLabel: r.serviceLabel,
        town: r.town,
        state: r.stateCode,
        timezone: Array.from(tz)[0]!.timezone,
        siteConfigPath: r.siteConfigPath,
        tracking:
          r.trackingStatus === 'provisioned'
            ? { status: 'provisioned' as const, numberE164: r.trackingNumberE164! }
            : { status: 'placeholder' as const, numberE164: r.trackingNumberE164 },
        renter:
          r.renterName !== null
            ? { name: r.renterName, monthlyFeeCents: r.renterMonthlyFeeCents! }
            : null,
        avgJobValueCents: r.avgJobValueCents,
        assumedCloseRatePct: r.assumedCloseRatePct,
        allowedOrigins: r.allowedOrigins,
        receptionist: r.receptionist as LeadSiteConfig['receptionist']
      };
    },
    { db }
  );
}

/**
 * Switches the site's flows on in stub mode and seeds its tracked keywords. Runs as a Kynetic admin.
 * Turning a recipe on only records intent: every send still goes through the outbound gate, which
 * refuses while OUTBOUND_ENABLED is false.
 */
export async function applyLeadSiteSetup(
  ctx: TenantContextInput,
  actor: Actor,
  site: LeadSiteConfig,
  db?: Db
): Promise<{ flows: string[]; keywords: string[] }> {
  if (ctx.role !== 'admin') throw new AppError('FORBIDDEN');
  const plan = planFlows(site);
  const modules = await loadEnabledModules(ctx, { db });
  const done: string[] = [];
  for (const p of plan) {
    if (p.key === 'missed_call_textback') {
      const r = await saveMissedCallSettings(
        ctx,
        { enabled: true, body: String(p.settings.body), delaySeconds: 60 },
        db
      );
      if (!r.ok) throw new ValidationError({ missed_call_textback: [r.error] });
    } else if (p.recipe) {
      await withTenant(
        ctx,
        async (tx) => {
          // Re-running setup must not fail on the version check, so read the current version first.
          const [cur] = await tx
            .select({ v: automations.configVersion })
            .from(automations)
            .where(and(eq(automations.kind, 'template'), eq(automations.templateKey, p.recipe!)))
            .limit(1);
          return writeRecipeSettings(
            tx,
            ctx.tenantId,
            p.recipe!,
            { ifMatchVersion: cur?.v ?? 1, settings: p.settings },
            { origin: 'portal', actor: { type: 'user', id: ctx.userId } }
          );
        },
        { db }
      );
      await setAutomationEnabled(ctx, actor, p.recipe as 'speed_to_lead', true, modules, { db });
    } else {
      await withTenant(
        ctx,
        (tx) =>
          saveReviewSettings(tx, {
            ...REVIEW_SETTING_DEFAULTS,
            ...(p.settings as object)
          } as never),
        { db }
      );
    }
    done.push(p.key);
  }
  const mapped = toPortalSettings(site.receptionist, !!site.renter);
  if (!mapped.ok) throw new ValidationError(mapped.errors);
  await saveReceptionistSettings(ctx, mapped.settings, { db });
  const keywords = keywordsFor(site);
  for (const keyword of keywords)
    await addSeoKeyword(ctx, actor, { keyword, location: `${site.town}, ${site.state}` }, { db });
  return { flows: done, keywords };
}

/** The phrases a local owner would search. Short and plain; an admin can add more on the SEO screen. */
export function keywordsFor(site: Pick<LeadSiteConfig, 'serviceLabel' | 'town'>): string[] {
  const s = site.serviceLabel.toLowerCase();
  return [`${s} ${site.town.toLowerCase()}`, `${s} near me`, `${s} cost`];
}

export type CallResult = { callId: string; status: 'answered' | 'missed'; duplicate: boolean };

/**
 * Records one tracking-number call as a normal inbound `calls` row and fires `call.completed` (and
 * `call.missed`), so Missed Call Text Back and the timeline work unchanged. The caller becomes a contact
 * when the number is known. The same provider call id twice records nothing new.
 */
export async function recordTrackingCall(
  tenantId: string,
  ev: LeadSiteCallEvent,
  opts: { db?: Db } = {}
): Promise<CallResult> {
  const ctx: TenantContextInput = { tenantId, role: 'system' };
  return withTenant(
    ctx,
    async (tx) => {
      const [site] = await tx
        .select()
        .from(leadSites)
        .where(eq(leadSites.tenantId, tenantId))
        .limit(1);
      if (!site) throw new AppError('NOT_FOUND');
      if (site.trackingNumberE164 !== ev.trackingE164) throw new AppError('NOT_FOUND');
      const [dup] = await tx
        .select({ id: calls.id, outcome: calls.outcome })
        .from(calls)
        .where(and(eq(calls.provider, CALL_PROVIDER), eq(calls.providerCallId, ev.providerCallId)))
        .limit(1);
      if (dup) return { callId: dup.id, status: statusOfOutcome(dup.outcome), duplicate: true };

      let contactId: string | null = null;
      if (ev.callerE164) {
        const [known] = await tx
          .select({ id: contacts.id })
          .from(contacts)
          .where(eq(contacts.primaryPhoneE164, ev.callerE164))
          .limit(1);
        contactId =
          known?.id ??
          (
            await createContact(
              ctx,
              {
                firstName: '',
                phones: [ev.callerE164],
                emails: [],
                source: 'lead_site_call',
                status: 'new',
                tags: ['lead-site-call'],
                address: {},
                custom: {}
              },
              { tx, acknowledgeDuplicates: true, asLead: true }
            )
          ).id;
      }
      const callId = randomUUID();
      const outcome = outcomeFor(ev.status);
      const endedAt = new Date(ev.startedAt.getTime() + ev.durationS * 1000);
      await tx.insert(calls).values({
        id: callId,
        tenantId,
        provider: CALL_PROVIDER,
        providerCallId: ev.providerCallId,
        direction: 'inbound',
        startedAt: ev.startedAt.toISOString(),
        endedAt: endedAt.toISOString(),
        durationS: ev.durationS,
        outcome,
        contactId,
        extracted: { trackingNumber: ev.trackingE164 }
      } as never);
      await recordActivity(tx, {
        contactId,
        type: 'call',
        refTable: 'calls',
        refId: callId,
        summary: `Inbound call to the tracking number: ${ev.status} (${ev.durationS}s)`,
        actor: { type: 'system' },
        occurredAt: ev.startedAt
      });
      await emitEvent(tx, {
        name: 'call.completed',
        tenantId,
        actor: { type: 'system' },
        payload: {
          callId,
          contactId,
          outcome,
          direction: 'inbound',
          durationS: ev.durationS,
          startedAt: ev.startedAt.toISOString()
        }
      });
      if (ev.status === 'missed')
        await emitEvent(tx, {
          name: 'call.missed',
          tenantId,
          actor: { type: 'system' },
          payload: { callId, contactId, outcome, startedAt: ev.startedAt.toISOString() }
        });
      return { callId, status: ev.status, duplicate: false };
    },
    { db: opts.db }
  );
}

/** Looks a site up by its tracking number, for the call webhook. Null when no site owns it. */
export async function tenantForTrackingNumber(
  e164: string,
  db: Db = getDb()
): Promise<string | null> {
  const rows = await db.execute<{ tenant_id: string }>(
    sql`select tenant_id from lead_site_tenant_for_number(${e164})`
  );
  return Array.from(rows)[0]?.tenant_id ?? null;
}

/**
 * The renter (or a Kynetic admin for them) marks a job done. That queues one review ask through the
 * portal's own review flow, which applies consent, quiet hours and the outbound gate when it sends.
 */
export async function markLeadJobDone(
  ctx: TenantContextInput,
  input: { contactId: string; /** The deal (job) id. One ask per job. */ jobRef: string },
  opts: { db?: Db; now?: Date } = {}
) {
  if (!UUID.test(input.contactId) || !UUID.test(input.jobRef))
    throw new ValidationError({ jobRef: ['invalid'] });
  if (ctx.role !== 'owner' && ctx.role !== 'staff' && ctx.role !== 'admin')
    throw new AppError('FORBIDDEN');
  return withTenant(
    ctx,
    async (tx) => {
      await recordActivity(tx, {
        contactId: input.contactId,
        type: 'note',
        summary: 'Job marked done by the provider',
        actor: { type: 'user', id: ctx.userId }
      } as never);
      return autoRequestReview(
        ctx,
        tx,
        { contactId: input.contactId, source: 'job', sourceRef: input.jobRef },
        opts.now
      );
    },
    { db: opts.db }
  );
}

/** First day of the month a date falls in, YYYY-MM-01 (UTC). */
export const monthStart = (d: Date) => `${d.toISOString().slice(0, 7)}-01`;

/** The month to show when none is asked for. Kept here so pages do not call the clock while rendering. */
export const currentPeriod = () => monthStart(new Date());

/** Everything the monthly proof report needs, read in one tenant transaction. */
export async function loadProofReport(
  ctx: TenantContextInput,
  period: string,
  opts: { db?: Db } = {}
): Promise<ProofReport | null> {
  if (!/^\d{4}-\d{2}-01$/.test(period)) throw new ValidationError({ period: ['invalid'] });
  const end = new Date(`${period}T00:00:00Z`);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return withTenant(
    ctx,
    async (tx) => {
      const [site] = await tx
        .select()
        .from(leadSites)
        .where(eq(leadSites.tenantId, ctx.tenantId))
        .limit(1);
      if (!site) return null;
      const rows = await tx
        .select({
          startedAt: calls.startedAt,
          durationS: calls.durationS,
          outcome: calls.outcome,
          phone: contacts.primaryPhoneE164
        })
        .from(calls)
        .leftJoin(contacts, eq(contacts.id, calls.contactId))
        .where(
          and(
            eq(calls.direction, 'inbound'),
            gte(calls.startedAt, `${period}T00:00:00Z`),
            lt(calls.startedAt, end.toISOString())
          )
        );
      const leadRows = await tx
        .select({ createdAt: contacts.createdAt })
        .from(contacts)
        .where(
          and(
            eq(contacts.source, 'lead_site'),
            gte(contacts.createdAt, `${period}T00:00:00Z`),
            lt(contacts.createdAt, end.toISOString())
          )
        );
      const seo = await buildSeoSummary(tx, period);
      return buildProofReport({
        siteName: `${site.serviceLabel} ${site.town}`,
        serviceLabel: site.serviceLabel,
        town: site.town,
        state: site.stateCode,
        period,
        calls: rows.map((r) => ({
          startedAt: new Date(r.startedAt).toISOString(),
          durationS: r.durationS ?? 0,
          status: statusOfOutcome(r.outcome),
          callerE164: r.phone
        })),
        leads: leadRows.map((r) => ({ createdAt: r.createdAt })),
        ranks: seo.ranks,
        avgJobValueCents: site.avgJobValueCents,
        assumedCloseRatePct: site.assumedCloseRatePct,
        renter:
          site.renterName !== null
            ? { name: site.renterName, monthlyFeeCents: site.renterMonthlyFeeCents! }
            : null,
        trackingStatus: site.trackingStatus as 'placeholder' | 'provisioned',
        sample: site.isSample
      });
    },
    { db: opts.db }
  );
}
