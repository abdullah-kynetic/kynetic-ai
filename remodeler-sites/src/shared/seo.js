// Head tags, schema.org JSON-LD, sitemap and robots. Everything is built only from the client config.
import { esc, jsonForScript } from './escape.js';

/**
 * schema.org HomeAndConstructionBusiness (a LocalBusiness subtype). Only config data goes in:
 * address only when given, aggregateRating only when a real rating_summary exists.
 * @param {import('../config.js').SiteConfig} cfg
 * @returns {Record<string, any>}
 */
export function buildJsonLd(cfg) {
  /** @type {Record<string, any>} */
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'HomeAndConstructionBusiness',
    name: cfg.business.name,
    url: cfg.seo.site_url,
    telephone: cfg.contact.phone.tel,
    description: cfg.seo.description,
    areaServed: (cfg.service_areas.length ? cfg.service_areas : [cfg.city]).map((t) => ({ '@type': 'City', name: t })),
  };
  if (cfg.contact.email) ld.email = cfg.contact.email;
  const a = cfg.contact.address;
  if (a) {
    ld.address = typeof a === 'string'
      ? { '@type': 'PostalAddress', streetAddress: a }
      : { '@type': 'PostalAddress', ...(a.street && { streetAddress: a.street }), ...(a.city && { addressLocality: a.city }), ...(a.state && { addressRegion: a.state }), ...(a.zip && { postalCode: a.zip }) };
  }
  if (cfg.rating_summary) {
    ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: cfg.rating_summary.rating, reviewCount: cfg.rating_summary.count, bestRating: 5 };
  }
  ld.hasOfferCatalog = {
    '@type': 'OfferCatalog',
    name: 'Services',
    itemListElement: cfg.services.map((s) => ({ '@type': 'Offer', itemOffered: { '@type': 'Service', name: s.name } })),
  };
  return ld;
}

/** Tiny monogram favicon as a data URI (no request). @param {import('../config.js').SiteConfig} cfg */
export function faviconHref(cfg) {
  const letter = esc(cfg.business.name.trim().charAt(0).toUpperCase() || 'R');
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='6' fill='${cfg.colors.primary}'/><text x='16' y='23' font-family='sans-serif' font-size='20' font-weight='700' text-anchor='middle' fill='${cfg.derived.onPrimary}'>${letter}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * @param {import('../config.js').SiteConfig & {hero: {image?: any}}} cfg
 * @param {{preloadFonts: string[]}} o font file names (relative to the page) to preload
 */
export function headTags(cfg, o) {
  const s = cfg.seo;
  const abs = (/** @type {string} */ p) => new URL(p, s.site_url).href;
  const tags = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${esc(s.title)}</title>`,
    `<meta name="description" content="${esc(s.description)}">`,
    `<link rel="canonical" href="${esc(s.site_url)}">`,
    s.noindex ? '<meta name="robots" content="noindex, nofollow">' : '<meta name="robots" content="index, follow">',
    `<meta name="theme-color" content="${esc(cfg.colors.primary)}">`,
    `<meta property="og:type" content="website"><meta property="og:title" content="${esc(s.title)}"><meta property="og:description" content="${esc(s.description)}"><meta property="og:url" content="${esc(s.site_url)}"><meta property="og:site_name" content="${esc(cfg.business.name)}">`,
    s.og_image && typeof s.og_image === 'object' ? `<meta property="og:image" content="${esc(abs(/** @type {any} */ (s.og_image).src))}">` : '',
    `<meta name="twitter:card" content="${s.og_image ? 'summary_large_image' : 'summary'}">`,
    `<link rel="icon" href="${faviconHref(cfg)}">`,
    ...o.preloadFonts.map((f) => `<link rel="preload" href="${esc(f)}" as="font" type="font/woff2" crossorigin>`),
    cfg.hero.image ? `<link rel="preload" href="${esc(cfg.hero.image.src)}" as="image" fetchpriority="high">` : '',
    '<script>document.documentElement.className+=" js"</script>',
  ];
  return tags.filter(Boolean).join('\n');
}

/** @param {import('../config.js').SiteConfig} cfg */
export function jsonLdScript(cfg) {
  return `<script type="application/ld+json">${jsonForScript(buildJsonLd(cfg))}</script>`;
}

/** @param {import('../config.js').SiteConfig} cfg */
export function renderSitemap(cfg) {
  const body = cfg.seo.noindex ? '' : `<url><loc>${esc(cfg.seo.site_url)}</loc></url>`;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>\n`;
}

/** @param {import('../config.js').SiteConfig} cfg */
export function renderRobots(cfg) {
  if (cfg.seo.noindex) return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\n\nSitemap: ${new URL('sitemap.xml', cfg.seo.site_url).href}\n`;
}
