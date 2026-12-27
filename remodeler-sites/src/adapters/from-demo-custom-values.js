// Turns a demo generator "custom values" JSON (crm/src/server/demo-generator/custom-values.ts) into a client config
// for one template. Read-only with respect to the demo generator: nothing there is imported or changed.
// Gaps get neutral defaults. Reviews are never invented, and a rating is passed on only when the custom values carry
// both a rating and a review count. A missing phone number or state is an error, because a page cannot honestly guess them.
import { TEMPLATE_META } from '../templates/meta.js';
import { isHex } from '../shared/color.js';
import { SCENE_KINDS } from '../shared/art.js';

const DEFAULT_CTA = { luxury: 'Start a project', bold: 'Request a bid', warm: 'Book a free visit', minimal: 'Book a consultation', leadgen: 'Get my free quote' };
const PLACEHOLDER_HERO = { luxury: 'living', bold: 'exterior', warm: 'kitchen', minimal: 'living', leadgen: 'kitchen' };

/**
 * @typedef {Object} AdapterOptions
 * @property {string} template one of the template names
 * @property {string} [state] two-letter state. Needed when it cannot be read from business.metro ("Dallas, TX").
 * @property {string} [siteUrl] https address the site will live at. Defaults to an example.com demo path.
 * @property {boolean} [noindex] default true: demo sites should not be indexed
 */

/**
 * @param {Record<string, any>} cv demo generator custom values
 * @param {AdapterOptions} opts
 * @returns {{config: Record<string, any>, notes: string[]}}
 */
export function fromDemoCustomValues(cv, opts) {
  if (!opts || !TEMPLATE_META[opts.template]) throw new Error(`adapter: template must be one of ${Object.keys(TEMPLATE_META).join(', ')}`);
  const b = cv?.business;
  if (!b || !String(b.name || '').trim()) throw new Error('adapter: custom values need business.name');
  /** @type {string[]} */
  const notes = [];
  const phone = String(b.phone_display || '').trim();
  if (!phone) throw new Error('adapter: business.phone_display is empty. A site needs the business phone number; it is not guessed.');
  const metro = String(b.metro || '');
  const state = opts.state || (metro.match(/,\s*([A-Z]{2})\b/) || [])[1];
  if (!state) throw new Error('adapter: state is unknown. Pass options.state (two letters), or give business.metro like "Dallas, TX".');
  const city = String(b.city || '').trim() || metro.split(',')[0].trim();
  if (!city) throw new Error('adapter: business.city (or a metro) is required');

  const isSample = Boolean(cv.meta?.is_sample || cv.meta?.placeholder);
  const tmpl = opts.template;
  const name = String(b.name).trim();

  /** @type {Record<string, any>} */
  const config = {
    template: tmpl,
    business: { name },
    contact: { phone: { display: phone } },
    cta: { primary: DEFAULT_CTA[/** @type {keyof typeof DEFAULT_CTA} */ (tmpl)] },
    hero: {},
    services: [],
    city,
    state,
    seo: { site_url: opts.siteUrl || `https://example.com/demo/${cv.slug || 'site'}/`, noindex: opts.noindex !== false },
    flags: { is_sample: isSample },
  };

  const owner = String(b.owner_first_name || '').trim();
  if (owner) config.business.owner_name = owner;
  else notes.push('owner_first_name is empty: no owner name shown');

  // Colours: only valid six-digit hex values override the template defaults.
  if (b.colors && typeof b.colors === 'object') {
    const colors = Object.fromEntries(Object.entries(b.colors).filter(([k, v]) => ['primary', 'accent', 'background', 'text', 'dark'].includes(k) && isHex(/** @type {string} */ (v))));
    if (Object.keys(colors).length) config.colors = colors;
  }

  // Logo: an inline SVG data address becomes inline SVG; anything else falls back to the text wordmark.
  const uri = String(b.logo_data_uri || '');
  const svgMatch = uri.match(/^data:image\/svg\+xml(;charset=[\w-]+)?(;base64)?,(.*)$/s);
  if (svgMatch) {
    try {
      const text = svgMatch[2] ? Buffer.from(svgMatch[3], 'base64').toString('utf8') : decodeURIComponent(svgMatch[3]);
      if (text.trim().startsWith('<svg')) config.business.logo = text;
    } catch {
      notes.push('logo_data_uri could not be decoded: text wordmark used');
    }
  } else if (uri) notes.push('logo_data_uri is not an SVG: text wordmark used (copy the logo file next to the client JSON and set business.logo to use it)');
  if (b.logo_url) notes.push('logo_url is a remote address and is never loaded by a built page: text wordmark used');
  if (!config.business.logo && b.logo_fallback_text && String(b.logo_fallback_text).trim() !== name) notes.push('logo_fallback_text differs from the business name and is ignored');

  // Services: the specialties list, or one neutral entry.
  const specialties = Array.isArray(b.specialties) ? b.specialties.map((s) => String(s).trim()).filter(Boolean) : [];
  if (specialties.length) config.services = specialties.map((s) => ({ name: s }));
  else {
    config.services = [{ name: 'Home remodeling' }];
    notes.push('no specialties: one neutral "Home remodeling" service used');
  }

  config.hero.headline = `Remodeling in ${city}, ${state}`;
  config.hero.subheadline = specialties.length ? `${name}: ${specialties.slice(0, 3).join(', ')}.` : `${name} serves ${city} and nearby.`;
  config.service_areas = [city];

  // Photos: only local relative paths can be used (remote URLs would be external requests).
  const photos = Array.isArray(b.project_photos) ? b.project_photos.map(String) : [];
  const usable = photos.filter((p) => p && !/^[a-z][a-z0-9+.-]*:/i.test(p) && !p.startsWith('//') && !p.startsWith('/'));
  if (photos.length > usable.length) notes.push(`${photos.length - usable.length} project photo(s) skipped: remote or absolute paths are not used (copy files next to the client JSON)`);
  if (usable.length) {
    config.hero.image = usable[0];
    config.projects = usable.map((p, i) => ({ title: `Project photo ${i + 1}`, image: p }));
  } else if (isSample) {
    const kind = PLACEHOLDER_HERO[/** @type {keyof typeof PLACEHOLDER_HERO} */ (tmpl)];
    if (SCENE_KINDS.includes(kind)) config.hero.image = `placeholder:${kind}`;
    notes.push('no project photos: sample placeholder artwork used for the hero');
  } else notes.push('no project photos: hero has no image (add photos before publishing)');

  // Rating only when both numbers are present. Reviews are never created.
  if (typeof b.rating === 'number' && typeof b.review_count === 'number' && b.review_count > 0 && b.rating >= 1 && b.rating <= 5) {
    config.rating_summary = { rating: b.rating, count: b.review_count };
  } else if (b.rating != null || b.review_count != null) notes.push('rating or review_count incomplete: no rating shown');

  if (typeof cv.cta_url === 'string' && /^https:\/\//.test(cv.cta_url)) config.cta.booking_url = cv.cta_url;
  else if (cv.cta_url) notes.push('cta_url is not https: buttons scroll to the form instead');
  if (b.website) notes.push('business.website is the prospect\'s current site and is not used as the new site address');
  return { config, notes };
}
