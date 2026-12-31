// Small HTML building blocks shared by all templates. Markup stays semantic and classless where possible;
// each template styles the same class names in its own way.
import { esc } from './escape.js';

/** @typedef {import('./images.js').Img} Img */

/**
 * <img> (or <picture>) with width/height set so layout never shifts.
 * @param {Img | undefined} img
 * @param {{cls?: string, eager?: boolean, sizes?: string, alt?: string}} [o]
 */
export function imgTag(img, o = {}) {
  if (!img) return '';
  const alt = o.alt ?? img.alt;
  const load = o.eager ? 'fetchpriority="high" decoding="async"' : 'loading="lazy" decoding="async"';
  const tag = `<img${o.cls ? ` class="${esc(o.cls)}"` : ''} src="${esc(img.src)}" width="${img.width}" height="${img.height}" alt="${esc(alt)}" ${load}${o.sizes ? ` sizes="${esc(o.sizes)}"` : ''}>`;
  if (!img.avif && !img.webp) return tag;
  return `<picture>${img.avif ? `<source type="image/avif" srcset="${esc(img.avif)}">` : ''}${img.webp ? `<source type="image/webp" srcset="${esc(img.webp)}">` : ''}${tag}</picture>`;
}

/** Paragraphs from plain text (blank line = new paragraph). @param {string} text @param {string} [cls] */
export function paras(text, cls = '') {
  return String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
    .map((p) => `<p${cls ? ` class="${cls}"` : ''}>${esc(p)}</p>`).join('');
}

/** @param {import('../config.js').SiteConfig} cfg @param {string} [cls] @param {string} [label] */
export function phoneLink(cfg, cls = '', label) {
  return `<a${cls ? ` class="${esc(cls)}"` : ''} href="tel:${esc(cfg.contact.phone.tel)}">${label ?? esc(cfg.contact.phone.display)}</a>`;
}

/** Primary call-to-action link. @param {import('../config.js').SiteConfig} cfg @param {string} [cls] @param {string} [label] */
export function ctaLink(cfg, cls = 'btn', label) {
  const ext = cfg.cta.booking_url ? ' rel="noopener"' : '';
  return `<a class="${esc(cls)}" href="${esc(cfg.derived.ctaHref)}"${ext}>${esc(label ?? cfg.cta.primary)}</a>`;
}

/** @param {import('../config.js').SiteConfig} cfg @param {string} [cls] */
export function secondaryLink(cfg, cls = 'btn btn-ghost') {
  if (!cfg.cta.secondary) return '';
  return `<a class="${esc(cls)}" href="#work">${esc(cfg.cta.secondary)}</a>`;
}

const STAR = '<svg viewBox="0 0 100 20" aria-hidden="true" focusable="false"><path d="M10 1l2.6 5.6 6.1.7-4.5 4.2 1.2 6L10 14.5 4.6 17.5l1.2-6L1.3 7.3l6.1-.7z M30 1l2.6 5.6 6.1.7-4.5 4.2 1.2 6L30 14.5l-5.4 3 1.2-6-4.5-4.2 6.1-.7z M50 1l2.6 5.6 6.1.7-4.5 4.2 1.2 6L50 14.5l-5.4 3 1.2-6-4.5-4.2 6.1-.7z M70 1l2.6 5.6 6.1.7-4.5 4.2 1.2 6L70 14.5l-5.4 3 1.2-6-4.5-4.2 6.1-.7z M90 1l2.6 5.6 6.1.7-4.5 4.2 1.2 6L90 14.5l-5.4 3 1.2-6-4.5-4.2 6.1-.7z"/></svg>';

/** Star rating graphic, fractional. @param {number} rating */
export function stars(rating) {
  const pct = Math.max(0, Math.min(100, (rating / 5) * 100));
  return `<span class="stars" role="img" aria-label="Rated ${esc(String(rating))} out of 5"><span class="st-bg">${STAR}</span><span class="st-fg" style="width:${pct}%">${STAR}</span></span>`;
}

/** One line like "4.9 from 127 reviews on Google". Only from config. @param {import('../config.js').SiteConfig} cfg */
export function ratingLine(cfg) {
  const rs = cfg.rating_summary;
  if (!rs) return '';
  return `${rs.rating} from ${rs.count} review${rs.count === 1 ? '' : 's'}${rs.source ? ` on ${rs.source}` : ''}`;
}

/** @param {import('../config.js').SiteConfig} cfg */
export function hasBeforeAfter(cfg) {
  return cfg.before_after.length > 0;
}

/** Before/after reveal slider. Works without JS as two stacked images. @param {{before: Img, after: Img, caption?: string}} item */
export function beforeAfter(item) {
  const { before, after, caption } = item;
  return `<figure class="ba" data-ba>
<div class="ba-stage" style="--ratio:${after.width}/${after.height}">
${imgTag(after, { cls: 'ba-after', sizes: '(min-width:900px) 50vw, 100vw' })}
${imgTag(before, { cls: 'ba-before', sizes: '(min-width:900px) 50vw, 100vw' })}
<span class="ba-tag ba-tag-b">Before</span><span class="ba-tag ba-tag-a">After</span>
<input class="ba-range" type="range" min="0" max="100" value="50" aria-label="Drag to compare before and after${caption ? `: ${esc(caption)}` : ''}">
<span class="ba-handle" aria-hidden="true"></span>
</div>${caption ? `<figcaption>${esc(caption)}</figcaption>` : ''}</figure>`;
}

/** FAQ using native details/summary (keyboard accessible, no JS). @param {import('../config.js').SiteConfig} cfg @param {string} [cls] */
export function faqList(cfg, cls = 'faq') {
  if (!cfg.faqs.length) return '';
  return `<div class="${cls}">${cfg.faqs.map((f) => `<details><summary>${esc(f.q)}</summary><div class="faq-a"><p>${esc(f.a)}</p></div></details>`).join('')}</div>`;
}

/**
 * Quote form. Sends nothing unless a form endpoint was set at build time AND flags.form_enabled is true.
 * @param {import('../config.js').SiteConfig} cfg
 * @param {{key: string, id?: string, button?: string, compact?: boolean, endpoint?: string, heading?: string, intro?: string, headingTag?: string}} o
 */
export function quoteForm(cfg, o) {
  const live = Boolean(o.endpoint && cfg.flags.form_enabled);
  const f = (/** @type {string} */ n) => `${o.key}-${n}`;
  const tag = o.headingTag || 'h3';
  const services = cfg.services.map((s) => `<option>${esc(s.name)}</option>`).join('');
  return `<form class="qform"${o.id ? ` id="${esc(o.id)}"` : ''} method="post" ${live ? `action="${esc(/** @type {string} */ (o.endpoint))}"` : 'action="#" data-stub'}>
${o.heading ? `<${tag} class="qform-title">${esc(o.heading)}</${tag}>` : ''}${o.intro ? `<p class="qform-intro">${esc(o.intro)}</p>` : ''}
<div class="form-fields">
<div class="field"><label for="${f('name')}">Your name</label><input id="${f('name')}" name="name" type="text" autocomplete="name" required></div>
<div class="field"><label for="${f('phone')}">Phone</label><input id="${f('phone')}" name="phone" type="tel" autocomplete="tel" inputmode="tel" required></div>
${o.compact ? '' : `<div class="field"><label for="${f('email')}">Email (optional)</label><input id="${f('email')}" name="email" type="email" autocomplete="email"></div>`}
<div class="field"><label for="${f('type')}">Project type</label><select id="${f('type')}" name="project">${services}<option>Something else</option></select></div>
${o.compact ? '' : `<div class="field field-wide"><label for="${f('msg')}">Tell us about the project</label><textarea id="${f('msg')}" name="details" rows="3"></textarea></div>`}
<div class="hp"><label for="${f('hp')}">Leave this field empty</label><input id="${f('hp')}" name="website" type="text" tabindex="-1" autocomplete="off"></div>
<button class="btn btn-form" type="submit">${esc(o.button || cfg.cta.primary)}</button>
</div>
${live ? '' : `<div class="form-done" role="status" tabindex="-1" hidden><p><strong>Thank you. Nothing was sent.</strong> This form is not connected to anything yet, so nobody has received your details. Please call ${phoneLink(cfg)} to reach ${esc(cfg.business.name)}.</p></div>`}
</form>`;
}

/** Sticky call + quote bar, visible on phones only (CSS). @param {import('../config.js').SiteConfig} cfg @param {string} [quoteLabel] */
export function stickyBar(cfg, quoteLabel) {
  return `<div class="sticky-bar"><a class="sb-call" href="tel:${esc(cfg.contact.phone.tel)}">Call ${esc(cfg.contact.phone.display)}</a><a class="sb-quote" href="${esc(cfg.derived.ctaHref)}">${esc(quoteLabel || cfg.cta.primary)}</a></div>`;
}

/** Visible note on sample sites. @param {import('../config.js').SiteConfig} cfg */
export function sampleNote(cfg) {
  return cfg.flags.is_sample ? '<div class="sample-note" role="note">Sample site. Fictional business and placeholder artwork, for design preview only.</div>' : '';
}

/** Brand mark: logo image, inline SVG, or text wordmark. @param {any} cfg @param {string} [cls] */
export function brand(cfg, cls = 'brand') {
  const logo = cfg.logo || { kind: 'text' };
  let inner;
  if (logo.kind === 'img') inner = imgTag(logo.img, { cls: 'brand-logo', eager: true, alt: `${cfg.business.name} logo` });
  else if (logo.kind === 'svg') inner = `<span class="brand-logo brand-svg" role="img" aria-label="${esc(cfg.business.name)} logo">${logo.svg}</span>`;
  else inner = `<span class="brand-mark" aria-hidden="true">${esc(cfg.business.name.trim().charAt(0).toUpperCase())}</span><span class="brand-name">${esc(cfg.business.name)}</span>`;
  const label = logo.kind === 'text' ? '' : ` aria-label="${esc(cfg.business.name)}, home"`;
  return `<a class="${cls}" href="#top"${label}>${inner}</a>`;
}

/** Nav items for sections that exist. @param {import('../config.js').SiteConfig} cfg @param {Record<string, string>} labels */
export function navItems(cfg, labels = {}) {
  const l = { services: 'Services', work: 'Projects', process: 'Process', reviews: 'Reviews', areas: 'Areas', faq: 'FAQ', ...labels };
  /** @type {Array<[string, string]>} */
  const items = [['services', l.services]];
  if (cfg.projects.length || cfg.before_after.length) items.push(['work', l.work]);
  if (cfg.process.length) items.push(['process', l.process]);
  if (cfg.reviews.length) items.push(['reviews', l.reviews]);
  if (cfg.service_areas.length) items.push(['areas', l.areas]);
  if (cfg.faqs.length) items.push(['faq', l.faq]);
  return items;
}

/** @param {Array<[string, string]>} items @param {string} [cls] */
export function navHtml(items, cls = 'nav') {
  return `<nav class="${cls}" id="nav" aria-label="Main">${items.map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join('')}</nav>`;
}

/** Menu toggle button (works with the shared script). */
export function menuButton(cls = 'menu-btn') {
  return `<button class="${cls}" type="button" aria-expanded="false" aria-controls="nav"><span class="menu-ico" aria-hidden="true"></span><span class="menu-lbl">Menu</span></button>`;
}

/** @param {import('../config.js').SiteConfig} cfg */
export function addressLines(cfg) {
  const a = cfg.contact.address;
  if (!a) return '';
  if (typeof a === 'string') return esc(a);
  return esc([a.street, [a.city, a.state].filter(Boolean).join(', '), a.zip].filter(Boolean).join(', '));
}

/** Footer contact list (only fields in config). @param {import('../config.js').SiteConfig} cfg */
export function contactList(cfg, cls = 'contact-list') {
  const rows = [`<li>${phoneLink(cfg)}</li>`];
  if (cfg.contact.email) rows.push(`<li><a href="mailto:${esc(cfg.contact.email)}">${esc(cfg.contact.email)}</a></li>`);
  if (cfg.contact.address) rows.push(`<li>${addressLines(cfg)}</li>`);
  if (cfg.contact.hours) rows.push(`<li>${esc(cfg.contact.hours)}</li>`);
  return `<ul class="${cls}">${rows.join('')}</ul>`;
}

/** Town list. @param {import('../config.js').SiteConfig} cfg */
export function areaList(cfg, cls = 'areas') {
  if (!cfg.service_areas.length) return '';
  return `<ul class="${cls}">${cfg.service_areas.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
}

/** Financing block content, only when enabled. @param {import('../config.js').SiteConfig} cfg */
export function financingParts(cfg) {
  const f = cfg.financing;
  if (!f.enabled) return null;
  const link = f.url && /^https:\/\//.test(f.url) ? `<a class="btn btn-ghost" href="${esc(f.url)}" rel="noopener">Learn about financing</a>` : '';
  return { headline: f.headline || 'Financing', text: f.text || '', link };
}

/** Review card. @param {import('../config.js').SiteConfig['reviews'][number]} r */
export function reviewCard(r, cls = 'review') {
  const meta = [r.source, r.date].filter(Boolean).join(' · ');
  return `<figure class="${cls}">${r.rating ? stars(r.rating) : ''}<blockquote><p>${esc(r.text)}</p></blockquote><figcaption><strong>${esc(r.author)}</strong>${meta ? `<span>${esc(meta)}</span>` : ''}</figcaption></figure>`;
}

/**
 * Escape a headline and wrap one chosen word (from config) in markup.
 * @param {string} headline @param {string | undefined} word @param {string} open @param {string} close
 */
export function highlightWord(headline, word, open, close) {
  if (!word) return esc(headline);
  const i = headline.toLowerCase().indexOf(word.toLowerCase());
  if (i < 0) return esc(headline);
  return `${esc(headline.slice(0, i))}${open}${esc(headline.slice(i, i + word.length))}${close}${esc(headline.slice(i + word.length))}`;
}

/** Zero-padded index like 01. @param {number} i */
export const num = (i) => String(i + 1).padStart(2, '0');

/** Sort nav items into a template's own order. @param {Array<[string, string]>} items @param {string[]} order */
export function orderNav(items, order) {
  return [...items].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
}
