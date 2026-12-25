// Config loading and validation for one rank and rent site.

export const PHONE_PLACEHOLDER = '[TRACKING NUMBER]';
export const URL_PLACEHOLDER = '[SITE URL]';

/**
 * @typedef {Object} ServiceItem
 * @property {string} name
 * @property {string} [description]
 *
 * @typedef {Object} Faq
 * @property {string} q
 * @property {string} a
 *
 * @typedef {Object} SiteConfig
 * @property {boolean} example
 * @property {boolean} noindex
 * @property {string} service
 * @property {string} town
 * @property {string} state
 * @property {string} phone
 * @property {string} site_url
 * @property {string} intro
 * @property {ServiceItem[]} services
 * @property {string[]} service_areas
 * @property {Faq[]} faqs
 */

// Claims this template must never make. A config that contains one fails the build.
/** @type {Array<[RegExp, string]>} */
const FORBIDDEN_CLAIMS = [
  [/family[- ]owned/i, '"family owned"'],
  [/\b\d+\+?\s*years?\b/i, 'a number of years (years in business or experience)'],
  [/years? (in business|of experience)/i, 'years in business or experience'],
  [/licen[sc]e\s*(#|no\b|number)/i, 'a license number'],
  [/\b\d(\.\d)?\s*(-|\s)?stars?\b/i, 'a star rating'],
  [/\b(five|5)[- ]star\b/i, 'a star rating'],
  [/\b(reviews?|testimonials?|rated|top[- ]rated)\b/i, 'reviews, testimonials or ratings'],
  [/\b(best|#1|number one)\b/i, 'a "best" or "#1" claim'],
  [/\b(our (team|crew|staff|technicians))\b/i, 'staff claims'],
  [/\bsince\s+(19|20)\d\d\b/i, 'a founding year'],
];

/** Normalize a US phone number to digits, or return null. */
export function normalizePhone(value) {
  const digits = String(value).replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return null;
}

export function isPhoneValid(value) {
  if (typeof value !== 'string') return false;
  if (value === PHONE_PLACEHOLDER) return true;
  if (!/^[+()\d\s.-]+$/.test(value)) return false;
  return normalizePhone(value) !== null;
}

/** Display form: (956) 555-0100, or the placeholder text unchanged. */
export function formatPhone(value) {
  if (value === PHONE_PLACEHOLDER) return value;
  const d = normalizePhone(value);
  if (!d) return value;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/** tel: href, or "tel:" with nothing after it for the placeholder. */
export function telHref(value) {
  if (value === PHONE_PLACEHOLDER) return 'tel:';
  const d = normalizePhone(value);
  return d ? `tel:+1${d}` : 'tel:';
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function collectStrings(config) {
  /** @type {Array<[string, string]>} */
  const out = [];
  for (const key of ['service', 'town', 'intro']) {
    if (typeof config[key] === 'string') out.push([key, config[key]]);
  }
  if (Array.isArray(config.services)) {
    config.services.forEach((s, i) => {
      if (typeof s === 'string') out.push([`services[${i}]`, s]);
      else if (s && typeof s === 'object') {
        if (typeof s.name === 'string') out.push([`services[${i}].name`, s.name]);
        if (typeof s.description === 'string') out.push([`services[${i}].description`, s.description]);
      }
    });
  }
  if (Array.isArray(config.service_areas)) {
    config.service_areas.forEach((s, i) => typeof s === 'string' && out.push([`service_areas[${i}]`, s]));
  }
  if (Array.isArray(config.faqs)) {
    config.faqs.forEach((f, i) => {
      if (f && typeof f === 'object') {
        if (typeof f.q === 'string') out.push([`faqs[${i}].q`, f.q]);
        if (typeof f.a === 'string') out.push([`faqs[${i}].a`, f.a]);
      }
    });
  }
  return out;
}

/**
 * Validate a parsed config. Returns a list of plain-English errors (empty when valid).
 * @param {unknown} input
 * @returns {string[]}
 */
export function validateConfig(input) {
  /** @type {string[]} */
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return ['config must be a JSON object'];
  }
  const c = /** @type {Record<string, any>} */ (input);

  for (const key of ['service', 'town', 'intro']) {
    if (!isNonEmptyString(c[key])) errors.push(`missing required field "${key}" (a non-empty text value)`);
  }
  if (!isNonEmptyString(c.state)) errors.push('missing required field "state" (two-letter code, for example TX)');
  else if (!/^[A-Z]{2}$/.test(c.state)) errors.push(`"state" must be a two-letter uppercase code, got "${c.state}"`);

  if (!isNonEmptyString(c.phone)) {
    errors.push(`missing required field "phone" (a US number, or the exact placeholder ${PHONE_PLACEHOLDER})`);
  } else if (!isPhoneValid(c.phone)) {
    errors.push(`"phone" must be a 10 digit US number or exactly ${PHONE_PLACEHOLDER}, got "${c.phone}"`);
  }

  if (!isNonEmptyString(c.site_url)) {
    errors.push(`missing required field "site_url" (an https URL, or the exact placeholder ${URL_PLACEHOLDER})`);
  } else if (c.site_url !== URL_PLACEHOLDER) {
    try {
      const u = new URL(c.site_url);
      if (u.protocol !== 'https:') errors.push(`"site_url" must start with https://, got "${c.site_url}"`);
    } catch {
      errors.push(`"site_url" must be a full https URL or exactly ${URL_PLACEHOLDER}, got "${c.site_url}"`);
    }
  }

  if (!Array.isArray(c.services) || c.services.length === 0) {
    errors.push('missing required field "services" (a list with at least one item)');
  } else {
    c.services.forEach((s, i) => {
      const name = typeof s === 'string' ? s : s && s.name;
      if (!isNonEmptyString(name)) errors.push(`services[${i}] needs a "name"`);
    });
  }

  if (!Array.isArray(c.service_areas) || c.service_areas.length === 0) {
    errors.push('missing required field "service_areas" (a list of nearby towns, at least one)');
  } else {
    c.service_areas.forEach((s, i) => {
      if (!isNonEmptyString(s)) errors.push(`service_areas[${i}] must be a non-empty text value`);
    });
  }

  if (!Array.isArray(c.faqs) || c.faqs.length === 0) {
    errors.push('missing required field "faqs" (a list of {"q", "a"} items, at least one)');
  } else {
    c.faqs.forEach((f, i) => {
      if (!f || !isNonEmptyString(f.q) || !isNonEmptyString(f.a)) errors.push(`faqs[${i}] needs both "q" and "a"`);
    });
  }

  for (const key of ['example', 'noindex']) {
    if (c[key] !== undefined && typeof c[key] !== 'boolean') errors.push(`"${key}" must be true or false`);
  }

  for (const [where, text] of collectStrings(c)) {
    for (const [re, label] of FORBIDDEN_CLAIMS) {
      if (re.test(text)) {
        errors.push(`${where} makes a claim this template does not allow (${label}): "${text}"`);
        break;
      }
    }
  }
  return errors;
}

/**
 * Fill defaults on a config that already passed validation.
 * @param {Record<string, any>} c
 * @returns {SiteConfig}
 */
export function normalizeConfig(c) {
  return {
    example: c.example === true,
    noindex: c.noindex === true,
    service: c.service.trim(),
    town: c.town.trim(),
    state: c.state,
    phone: c.phone.trim(),
    site_url: c.site_url.trim(),
    intro: c.intro.trim(),
    services: c.services.map((/** @type {any} */ s) =>
      typeof s === 'string' ? { name: s.trim() } : { name: s.name.trim(), description: s.description ? String(s.description).trim() : undefined },
    ),
    service_areas: c.service_areas.map((/** @type {string} */ s) => s.trim()),
    faqs: c.faqs.map((/** @type {any} */ f) => ({ q: f.q.trim(), a: f.a.trim() })),
  };
}
