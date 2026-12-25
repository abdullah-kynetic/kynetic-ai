import type { Actor } from '../../auth/permissions';
import { EXAMPLE_SITES } from '../../lead-sites/examples';
import { parseLeadSite } from '../../lead-sites/config';
import {
  applyLeadSiteSetup,
  createLeadSite,
  monthStart,
  recordTrackingCall,
  slugOf
} from '../../lead-sites/service';
import { createContact } from '../../contacts/service';
import type { PlatformContext } from '../../tenancy';

// Seeds the two example lead sites with clearly fake sample data: reserved 555-01xx numbers, a handful of
// calls (answered and missed) and form leads this month. Refuses to run unless the server is in stub mode
// with outbound off, and never against the production portal host. Sample rows are flagged is_sample.

export class SeedRefused extends Error {}

export function assertSafeToSeed(env: Record<string, string | undefined>) {
  if (env.LEAD_SITE_SEED_CONFIRM !== 'sample-only')
    throw new SeedRefused('Set LEAD_SITE_SEED_CONFIRM=sample-only to seed sample lead sites.');
  if (env.PROVIDER_MODE !== 'stub') throw new SeedRefused('PROVIDER_MODE must be stub.');
  if (env.OUTBOUND_ENABLED === 'true') throw new SeedRefused('OUTBOUND_ENABLED must be false.');
  if (/portal\.kyneticai\.com/i.test(env.APP_BASE_URL ?? ''))
    throw new SeedRefused('Refusing to seed the production portal.');
}

const CALLERS = ['+15555550111', '+15555550112', '+15555550113', '+15555550114', '+15555550115'];

export async function seedLeadSites(
  ctx: PlatformContext,
  actor: Actor,
  opts: { ownerEmail: string; now?: Date; only?: string }
) {
  const now = opts.now ?? new Date();
  const out: { slug: string; tenantId: string; calls: number; leads: number }[] = [];
  for (const [slug, input] of Object.entries(EXAMPLE_SITES)) {
    if (opts.only && opts.only !== slug) continue;
    const parsed = parseLeadSite(input);
    if (!parsed.ok) throw new Error(`${slug}: ${JSON.stringify(parsed.problems)}`);
    const site = parsed.value;
    const created = await createLeadSite(ctx, {
      ownerEmail: opts.ownerEmail,
      site: input,
      isSample: true
    });
    const tctx = { tenantId: created.tenantId, userId: ctx.userId, role: 'admin' as const };
    await applyLeadSiteSetup(tctx, actor, site);
    const base = new Date(`${monthStart(now)}T15:00:00Z`);
    const tracking = site.tracking.numberE164!;
    let calls = 0;
    for (const [i, caller] of CALLERS.entries()) {
      const missed = i % 3 === 2;
      await recordTrackingCall(created.tenantId, {
        providerCallId: `seed-${slugOf(site)}-${i}`,
        callerE164: caller,
        trackingE164: tracking,
        startedAt: new Date(base.getTime() + i * 86_400_000),
        durationS: missed ? 0 : 60 + i * 25,
        status: missed ? 'missed' : 'answered'
      });
      calls++;
    }
    let leads = 0;
    for (const [i, name] of ['Sample Lead One', 'Sample Lead Two'].entries()) {
      await createContact(
        { tenantId: created.tenantId, userId: ctx.userId, role: 'admin' },
        {
          firstName: name.split(' ')[0]!,
          lastName: name.split(' ').slice(1).join(' '),
          phones: [`+1555555020${i}`],
          emails: [],
          source: 'lead_site',
          status: 'new',
          tags: ['sample'],
          address: {},
          custom: {}
        },
        { acknowledgeDuplicates: true, asLead: true }
      );
      leads++;
    }
    out.push({ slug, tenantId: created.tenantId, calls, leads });
  }
  return out;
}
