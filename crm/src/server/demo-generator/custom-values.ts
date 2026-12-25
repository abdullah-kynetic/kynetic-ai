import { z } from 'zod';
import type { BrandProfile } from './brand-pull';
import type { ProblemCard } from './problem-card';
import { KYNETIC_FALLBACK_COLORS } from './constants';

// The custom-values JSON (Strategy/gtm-v2-and-free-stack.md section 2), validated on load.
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);

export const customValuesSchema = z.object({
  slug: z.string(),
  business: z.object({
    name: z.string().min(1).max(160),
    owner_first_name: z.string().max(60).default(''),
    logo_url: z.string().nullable().default(null),
    /** The logo file itself as a data address (at most 300 KB), so the share page loads nothing from the prospect's site. */
    logo_data_uri: z.string().max(450_000).nullable().default(null),
    logo_fallback_text: z.string().default(''),
    colors: z.object({ primary: hex, accent: hex, background: hex, text: hex, dark: hex }),
    phone_display: z.string().default(''),
    website: z.string().default(''),
    city: z.string().default(''),
    metro: z.string().default(''),
    specialties: z.array(z.string()).default([]),
    rating: z.number().nullable().default(null),
    review_count: z.number().nullable().default(null),
    project_photos: z.array(z.string()).default([])
  }),
  competitor: z
    .object({
      name: z.string().default(''),
      anonymize_in_public: z.boolean().default(true),
      meta_ads_active: z.number().nullable().default(null),
      months_running: z.number().nullable().default(null),
      prospect_meta_ads_active: z.number().nullable().default(null),
      ads: z
        .array(
          z.object({
            headline: z.string(),
            primary_text: z.string(),
            library_url: z.string().default('')
          })
        )
        .default([])
    })
    .default({
      name: '',
      anonymize_in_public: true,
      meta_ads_active: null,
      months_running: null,
      prospect_meta_ads_active: null,
      ads: []
    }),
  audit: z
    .object({
      leadsPerMonth: z.number().positive().optional(),
      callsPerMonth: z.number().positive().optional(),
      quotesPerMonth: z.number().positive().optional(),
      pastCustomerCount: z.number().positive().optional(),
      missedEstimateVisitsPerMonth: z.number().positive().optional(),
      averageJob: z.number().positive().optional(),
      closeRatePercent: z.number().positive().max(100).optional()
    })
    .default({}),
  cta_url: z.string().default('https://www.kyneticai.com'),
  /** Where each brand value came from. */
  brand_sources: z.record(z.string(), z.string()).default({}),
  /** Set by the automatic brand check. */
  brand_check: z.object({ confidence: z.string(), reason: z.string() }).nullable().default(null),
  meta: z.object({
    is_sample: z.boolean().default(false),
    placeholder: z.boolean().default(false),
    data_checked_on: z.string().default('')
  })
});
export type CustomValues = z.infer<typeof customValuesSchema>;

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'demo'
  );
}

function ownerFirst(s?: string) {
  return (s ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Merges a brand pull and a problem card into the custom values. Missing values fall back cleanly. */
export function buildCustomValues(input: {
  slug: string;
  businessName: string;
  website: string;
  metro: string;
  brand: BrandProfile;
  card: ProblemCard;
  ownerFirstName?: string;
  competitorName?: string;
  audit?: CustomValues['audit'];
  isSample?: boolean;
  placeholder?: boolean;
  today?: string;
}): CustomValues {
  const b = input.brand;
  const facts = input.card.facts as {
    reviewCount?: number | null;
    rating?: number | null;
    competitors?: { name: string }[];
  };
  const sources: Record<string, string> = {};
  if (b.name) sources.name = b.name.source;
  if (b.logoUrl) sources.logo = b.logoUrl.source;
  sources.primary_color = b.colors.primary.source;
  if (b.colors.accent) sources.accent_color = b.colors.accent.source;
  if (b.phone) sources.phone = b.phone.source;
  if (b.services) sources.specialties = b.services.source;
  const cv = {
    slug: input.slug,
    business: {
      name: input.businessName,
      owner_first_name: ownerFirst(input.ownerFirstName),
      logo_url: b.logoUrl?.value ?? null,
      logo_data_uri: null,
      logo_fallback_text: input.businessName,
      colors: {
        primary: b.colors.primary.value,
        accent: b.colors.accent?.value ?? KYNETIC_FALLBACK_COLORS.primary,
        background: '#ffffff',
        text: '#1a1a1a',
        dark: b.colors.dark?.value ?? KYNETIC_FALLBACK_COLORS.dark
      },
      phone_display: b.phone?.value ?? '',
      website: input.website,
      city: input.card.city,
      metro: input.metro,
      specialties: (b.services?.value ?? []).slice(0, 6),
      rating: facts.rating ?? null,
      review_count: facts.reviewCount ?? null,
      project_photos: []
    },
    competitor: {
      name: input.competitorName ?? facts.competitors?.[0]?.name ?? '',
      anonymize_in_public: true,
      meta_ads_active: null,
      months_running: null,
      prospect_meta_ads_active: null,
      ads: []
    },
    audit: input.audit ?? {},
    cta_url: 'https://www.kyneticai.com',
    brand_sources: sources,
    brand_check: null,
    meta: {
      is_sample: input.isSample ?? false,
      placeholder: input.placeholder ?? false,
      data_checked_on: input.today ?? new Date().toISOString().slice(0, 10)
    }
  };
  return customValuesSchema.parse(cv);
}
