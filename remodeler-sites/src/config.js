// Load, validate and normalise one client config. Build fails with clear messages on any error.
// The schema is documented in schema/site.schema.json; this file enforces it.
import { readFileSync } from 'node:fs';
import { isHex, contrast, readableOn } from './shared/color.js';
import { telFromDisplay } from './shared/escape.js';
import { TEMPLATE_NAMES, TEMPLATE_META } from './templates/meta.js';

/**
 * @typedef {{src: string, alt?: string, width?: number, height?: number, webp?: string, avif?: string}} ImageObj
 * @typedef {string | ImageObj} ImageInput
 * @typedef {Object} SiteConfig
 * @property {string} template
 * @property {{name: string, tagline?: string, logo?: string, owner_name?: string, owner_photo?: any, story?: string}} business
 * @property {{primary: string, accent: string, background: string, text: string, dark: string}} colors
 * @property {{phone: {display: string, tel: string}, email?: string, address?: any, hours?: string}} contact
 * @property {{primary: string, secondary?: string, booking_url?: string}} cta
 * @property {{headline: string, subheadline?: string, image?: any, badge?: string, highlight?: string}} hero
 * @property {Array<{name: string, description?: string, image?: any, starting_price?: string}>} services
 * @property {Array<{title: string, location?: string, image: any, before_image?: any, after_image?: any, summary?: string, facts?: Array<{label: string, value: string}>}>} projects
 * @property {Array<{before: any, after: any, caption?: string}>} before_after
 * @property {Array<{author: string, text: string, rating?: number, source?: string, date?: string}>} reviews
 * @property {{rating: number, count: number, source?: string} | null} rating_summary
 * @property {{enabled: boolean, headline?: string, text?: string, url?: string}} financing
 * @property {Array<{step?: string, title: string, text?: string}>} process
 * @property {Array<{value: string, label: string}>} stats
 * @property {string[]} trust_badges
 * @property {string} booking_status
 * @property {Array<{title: string, text?: string}>} why_us
 * @property {Array<{name: string, text?: string}>} materials
 * @property {string[]} service_areas
 * @property {string} city
 * @property {string} state
 * @property {Array<{q: string, a: string}>} faqs
 * @property {string} offer_bar
 * @property {{site_url: string, title: string, description: string, og_image?: string, noindex: boolean}} seo
 * @property {{is_sample: boolean, form_enabled: boolean}} flags
 * @property {{ctaHref: string, onPrimary: string, onAccent: string, onDark: string}} derived
 */

const COLOR_KEYS = ['primary', 'accent', 'background', 'text', 'dark'];

/** @param {unknown} v */
const isStr = (v) => typeof v === 'string' && v.trim() !== '';
/** @param {unknown} v */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * @param {unknown} raw
 * @param {string} [label] file or client name used in messages
 * @returns {{errors: string[], warnings: string[]}}
 */
export function validateConfig(raw, label = 'config') {
  /** @type {string[]} */
  const errors = [];
  /** @type {string[]} */
  const warnings = [];
  const err = (/** @type {string} */ path, /** @type {string} */ msg) => errors.push(`${label}: ${path} ${msg}`);
  if (!isObj(raw)) {
    errors.push(`${label}: file must contain a JSON object`);
    return { errors, warnings };
  }
  const c = /** @type {Record<string, any>} */ (raw);

  if (!isStr(c.template)) err('template', `is required (one of ${TEMPLATE_NAMES.join(', ')})`);
  else if (!TEMPLATE_NAMES.includes(c.template)) err('template', `"${c.template}" is not a known template (use one of ${TEMPLATE_NAMES.join(', ')})`);

  if (!isObj(c.business) || !isStr(c.business.name)) err('business.name', 'is required');
  if (isObj(c.business) && c.business.owner_photo !== undefined && !isImageInput(c.business.owner_photo)) err('business.owner_photo', 'must be a path, placeholder:portrait or an image object');

  if (c.colors !== undefined) {
    if (!isObj(c.colors)) err('colors', 'must be an object');
    else {
      for (const [k, v] of Object.entries(c.colors)) {
        if (!COLOR_KEYS.includes(k)) err(`colors.${k}`, `is not a known colour (use ${COLOR_KEYS.join(', ')})`);
        else if (!isHex(/** @type {string} */ (v))) err(`colors.${k}`, `"${v}" is not a hex colour like #1a2b3c`);
      }
    }
  }

  const phone = c.contact?.phone;
  if (!isObj(phone) || !isStr(phone.display)) err('contact.phone.display', 'is required (the number as shown on the page)');
  else if (String(phone.display).replace(/\D/g, '').length < 10) err('contact.phone.display', `"${phone.display}" does not look like a phone number`);
  if (isObj(phone) && phone.tel !== undefined && !/^\+?\d{7,15}$/.test(String(phone.tel))) err('contact.phone.tel', 'must be digits with an optional leading +');
  if (isObj(c.contact) && c.contact.email !== undefined && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(c.contact.email))) err('contact.email', 'is not a valid email address');

  if (!isObj(c.cta) || !isStr(c.cta.primary)) err('cta.primary', 'is required (main button label)');
  if (isObj(c.cta) && isStr(c.cta.booking_url) && !/^https:\/\//.test(c.cta.booking_url)) err('cta.booking_url', 'must be an https:// link (or empty to scroll to the form)');

  if (!isObj(c.hero) || !isStr(c.hero.headline)) err('hero.headline', 'is required');
  if (isObj(c.hero) && c.hero.image !== undefined && !isImageInput(c.hero.image)) err('hero.image', 'must be a path, placeholder:<kind> or an image object');
  if (isObj(c.hero) && isStr(c.hero.highlight) && isStr(c.hero.headline) && !c.hero.headline.toLowerCase().includes(c.hero.highlight.toLowerCase())) err('hero.highlight', `"${c.hero.highlight}" is not a word in hero.headline`);

  if (!Array.isArray(c.services) || c.services.length === 0) err('services', 'needs at least one service');
  else c.services.forEach((s, i) => { if (!isObj(s) || !isStr(s.name)) err(`services[${i}].name`, 'is required'); });

  if (!isStr(c.city)) err('city', 'is required');
  if (!isStr(c.state)) err('state', 'is required (two-letter state, for example TX)');
  else if (!/^[A-Z]{2}$/.test(c.state)) err('state', `"${c.state}" must be a two-letter uppercase state code`);

  if (!isObj(c.seo) || !isStr(c.seo.site_url)) err('seo.site_url', 'is required (the https address this site will live at)');
  else if (!/^https:\/\/[^\s/]+(\/\S*)?$/.test(c.seo.site_url)) err('seo.site_url', `"${c.seo.site_url}" must be an https:// URL`);

  checkArray(c, 'projects', (p, path) => {
    if (!isStr(p.title)) err(`${path}.title`, 'is required');
    if (!isImageInput(p.image)) err(`${path}.image`, 'is required (path, placeholder:<kind> or image object)');
  }, err);
  checkArray(c, 'before_after', (p, path) => {
    if (!isImageInput(p.before)) err(`${path}.before`, 'is required');
    if (!isImageInput(p.after)) err(`${path}.after`, 'is required');
  }, err);
  checkArray(c, 'reviews', (p, path) => {
    if (!isStr(p.author)) err(`${path}.author`, 'is required');
    if (!isStr(p.text)) err(`${path}.text`, 'is required');
    if (p.rating !== undefined && !(typeof p.rating === 'number' && p.rating >= 1 && p.rating <= 5)) err(`${path}.rating`, 'must be a number from 1 to 5');
  }, err);
  checkArray(c, 'process', (p, path) => { if (!isStr(p.title)) err(`${path}.title`, 'is required'); }, err);
  checkArray(c, 'stats', (p, path) => { if (!isStr(p.value) || !isStr(p.label)) err(path, 'needs both value and label'); }, err);
  checkArray(c, 'faqs', (p, path) => { if (!isStr(p.q) || !isStr(p.a)) err(path, 'needs both q and a'); }, err);
  checkArray(c, 'why_us', (p, path) => { if (!isStr(p.title)) err(`${path}.title`, 'is required'); }, err);
  checkArray(c, 'materials', (p, path) => { if (!isStr(p.name)) err(`${path}.name`, 'is required'); }, err);
  if (c.rating_summary !== undefined && c.rating_summary !== null) {
    const rs = c.rating_summary;
    if (!isObj(rs) || typeof rs.rating !== 'number' || rs.rating < 1 || rs.rating > 5 || !Number.isInteger(rs.count) || rs.count < 1) err('rating_summary', 'needs rating (1 to 5) and count (whole number, 1 or more), or leave it out');
  }
  if (c.financing !== undefined && !isObj(c.financing)) err('financing', 'must be an object');
  if (isObj(c.financing) && c.financing.enabled && !isStr(c.financing.headline) && !isStr(c.financing.text)) err('financing', 'is enabled but has no headline or text');
  if (c.service_areas !== undefined && !(Array.isArray(c.service_areas) && c.service_areas.every(isStr))) err('service_areas', 'must be a list of town names');

  if (errors.length === 0) {
    const tm = TEMPLATE_META[c.template];
    const colors = { ...tm.colors, ...(c.colors || {}) };
    if (contrast(colors.text, colors.background) < 4.5) warnings.push(`${label}: text colour ${colors.text} on background ${colors.background} has contrast ${contrast(colors.text, colors.background).toFixed(2)} (WCAG AA needs 4.5)`);
    if (!c.hero.image) warnings.push(`${label}: hero.image is empty, the hero will use a plain colour block`);
  }
  return { errors, warnings };
}

/** @param {unknown} v */
function isImageInput(v) {
  return isStr(v) || (isObj(v) && isStr(/** @type {any} */ (v).src));
}

/**
 * @param {Record<string, any>} c
 * @param {string} key
 * @param {(item: Record<string, any>, path: string) => void} check
 * @param {(path: string, msg: string) => void} err
 */
function checkArray(c, key, check, err) {
  if (c[key] === undefined) return;
  if (!Array.isArray(c[key])) return err(key, 'must be a list');
  c[key].forEach((item, i) => {
    if (!isObj(item)) return err(`${key}[${i}]`, 'must be an object');
    check(item, `${key}[${i}]`);
  });
}

/**
 * Fill defaults. Input must already pass validateConfig.
 * Nothing invented: lists default to empty, optional strings to empty.
 * @param {Record<string, any>} c
 * @returns {SiteConfig}
 */
export function normalizeConfig(c) {
  const tm = TEMPLATE_META[c.template];
  const colors = { ...tm.colors, ...(c.colors || {}) };
  const display = String(c.contact.phone.display).trim();
  const tel = c.contact.phone.tel ? String(c.contact.phone.tel) : telFromDisplay(display);
  const isSample = Boolean(c.flags?.is_sample);
  const services = c.services.map((/** @type {any} */ s) => ({ ...s }));
  const names = services.slice(0, 3).map((/** @type {any} */ s) => s.name);
  const title = c.seo.title || `${c.business.name} | Remodeling in ${c.city}, ${c.state}`;
  const description = c.seo.description || `${c.business.name} offers ${joinList(names)} in ${c.city}, ${c.state}. Call ${display} or request a quote online.`;
  const bookingUrl = isStr(c.cta.booking_url) ? c.cta.booking_url.trim() : '';
  return {
    template: c.template,
    business: { ...c.business },
    colors,
    contact: { ...c.contact, phone: { display, tel } },
    cta: { ...c.cta, booking_url: bookingUrl },
    hero: { ...c.hero },
    services,
    projects: (c.projects || []).map((/** @type {any} */ p) => ({ ...p })),
    before_after: (c.before_after || []).map((/** @type {any} */ p) => ({ ...p })),
    reviews: (c.reviews || []).map((/** @type {any} */ p) => ({ ...p })),
    rating_summary: c.rating_summary || null,
    financing: { enabled: Boolean(c.financing?.enabled), ...(c.financing || {}) },
    process: c.process || [],
    stats: c.stats || [],
    trust_badges: c.trust_badges || [],
    booking_status: c.booking_status || '',
    why_us: c.why_us || [],
    materials: c.materials || [],
    service_areas: c.service_areas || [],
    city: c.city,
    state: c.state,
    faqs: c.faqs || [],
    offer_bar: c.offer_bar || '',
    seo: { ...c.seo, site_url: c.seo.site_url.replace(/\/*$/, '/'), title, description, noindex: c.seo.noindex === undefined ? isSample : Boolean(c.seo.noindex) },
    flags: { is_sample: isSample, form_enabled: Boolean(c.flags?.form_enabled) },
    derived: {
      ctaHref: bookingUrl || '#quote',
      onPrimary: readableOn(colors.primary),
      onAccent: readableOn(colors.accent),
      onDark: readableOn(colors.dark),
    },
  };
}

/** @param {string[]} a */
function joinList(a) {
  if (a.length <= 1) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

/**
 * Read and parse a client file. Throws with a readable message on bad JSON.
 * @param {string} file
 * @returns {Record<string, any>}
 */
export function readClientFile(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new Error(`cannot read client file: ${file}`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${file}: invalid JSON (${/** @type {Error} */ (e).message})`);
  }
}
