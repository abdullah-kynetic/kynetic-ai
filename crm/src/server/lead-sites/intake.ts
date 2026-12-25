import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizePhone, type LeadPayload } from '../leads/payload';
import { LEAD_SITE_SOURCE, type LeadSiteConfig } from './config';

// What a rank-and-rent page's form posts (rank-and-rent/src/render.js: name, phone, need, town, page) and
// how it becomes the portal's normal lead. Pure: the route and the tests both call it.

export const SITE_FORM_MAX_BYTES = 8_000;

export const siteFormSchema = z.strictObject({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().min(7).max(40),
  need: z.string().trim().min(1).max(2000),
  town: z.string().trim().max(80).optional(),
  page: z.string().trim().max(300).optional(),
  /** Hidden field a person never fills. A bot does. */
  company: z.string().max(200).optional()
});
export type SiteForm = z.output<typeof siteFormSchema>;

export type SiteFormResult =
  | { ok: true; lead: LeadPayload }
  | { ok: false; reason: 'honeypot' | 'phone' | 'invalid' };

/** The retry key: the same number asking about the same page on the same day is one lead. */
export function externalIdFor(siteTenantId: string, phoneE164: string, page: string, day: string) {
  return createHash('sha256')
    .update(`${siteTenantId}|${phoneE164}|${page}|${day}`)
    .digest('hex')
    .slice(0, 40);
}

export function siteFormToLead(
  raw: unknown,
  site: Pick<LeadSiteConfig, 'serviceLabel' | 'town' | 'state'> & { tenantId: string },
  now: Date
): SiteFormResult {
  const parsed = siteFormSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'invalid' };
  const f = parsed.data;
  // A filled hidden field is a bot. Answer like a success so it learns nothing; store nothing.
  if (f.company && f.company.trim() !== '') return { ok: false, reason: 'honeypot' };
  const phone = normalizePhone(f.phone);
  if (!phone) return { ok: false, reason: 'phone' };
  const [first, ...rest] = f.name.split(/\s+/);
  const page = (f.page ?? '/').slice(0, 300);
  const lead: LeadPayload = {
    externalId: externalIdFor(site.tenantId, phone, page, now.toISOString().slice(0, 10)),
    source: LEAD_SITE_SOURCE,
    firstName: first!,
    ...(rest.length ? { lastName: rest.join(' ').slice(0, 120) } : {}),
    phone,
    serviceType: site.serviceLabel,
    message: f.need,
    businessState: site.state,
    address: { city: (f.town || site.town).slice(0, 100) },
    attribution: { pageUrl: page, utm_source: LEAD_SITE_SOURCE }
  } as LeadPayload;
  return { ok: true, lead };
}
