// High-conversion local lead-gen: offer bar, quote form in the hero, trust badges, before/after, sticky call bar.
import { esc } from '../../shared/escape.js';
import {
  imgTag, phoneLink, ctaLink, stars, ratingLine, beforeAfter, faqList, quoteForm, stickyBar, sampleNote,
  brand, navItems, navHtml, menuButton, contactList, areaList, financingParts, reviewCard, highlightWord, num, orderNav,
} from '../../shared/blocks.js';

const CHECK = '<svg class="ck" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M7.8 13.6 4.4 10.2l-1.4 1.4 4.8 4.8L17 7.2l-1.4-1.4z"/></svg>';

/** @param {any} cfg @param {{formEndpoint: string}} opts */
export function render(cfg, opts) {
  const nav = navHtml(orderNav(navItems(cfg, { work: 'Before & After', process: 'How it works', areas: 'Areas' }), ['services', 'work', 'process', 'reviews', 'areas', 'faq']));
  const hero = cfg.hero;
  const phone = cfg.contact.phone.display;

  const offer = cfg.offer_bar ? `<div class="offer"><div class="wrap offer-in"><span>${esc(cfg.offer_bar)}</span>${phoneLink(cfg, 'offer-call', `Call ${esc(phone)}`)}</div></div>` : '';

  const header = `<header class="hdr"><div class="wrap hdr-in">${brand(cfg)}${menuButton()}${nav}<div class="hdr-end">${phoneLink(cfg, 'btn btn-phone', `<span class="ph-ico" aria-hidden="true">&#9742;</span> ${esc(phone)}`)}${ctaLink(cfg, 'btn btn-accent')}</div></div></header>`;

  const heroSec = `<section class="hero" aria-labelledby="h1">${hero.image ? imgTag(hero.image, { cls: 'hero-img', eager: true, sizes: '100vw' }) : ''}<div class="hero-scrim"></div><div class="wrap hero-in"><div class="hero-copy">
${hero.badge ? `<p class="badge">${esc(hero.badge)}</p>` : ''}
<h1 id="h1">${highlightWord(hero.headline, hero.highlight, '<span class="hl">', '</span>')}</h1>
${hero.subheadline ? `<p class="hero-sub">${esc(hero.subheadline)}</p>` : ''}
<p class="hero-cta">${phoneLink(cfg, 'btn btn-phone btn-lg', `Call ${esc(phone)}`)}${cfg.cta.secondary && (cfg.projects.length || cfg.before_after.length) ? `<a class="btn btn-outline btn-lg" href="#work">${esc(cfg.cta.secondary)}</a>` : ''}</p>
${cfg.rating_summary ? `<p class="hero-rate">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}
</div><div class="hero-form">${quoteForm(cfg, { key: 'h', id: 'quote', compact: true, heading: 'Get your free quote', intro: cfg.cta.booking_url ? '' : 'Tell us what you need. It takes under a minute.', button: cfg.cta.primary, endpoint: opts.formEndpoint, headingTag: 'h2' })}${cfg.cta.booking_url ? `<p class="or-book">or ${ctaLink(cfg, 'book-link', 'book a time online')}</p>` : ''}</div></div></section>`;

  const badges = cfg.trust_badges.length > 0 || cfg.stats.length > 0
    ? `<section class="trust" aria-label="Why choose us"><ul class="wrap trust-in">${cfg.trust_badges.map((t) => `<li>${CHECK}<span>${esc(t)}</span></li>`).join('')}${cfg.stats.map((s) => `<li class="stat"><strong>${esc(s.value)}</strong><span>${esc(s.label)}</span></li>`).join('')}</ul></section>` : '';

  const services = `<section class="sec services" id="services" aria-labelledby="svc-h"><div class="wrap"><header class="sec-head"><h2 id="svc-h">Our services in ${esc(cfg.city)}</h2><p>Pick a project to get a free quote.</p></header>
<ul class="cards">${cfg.services.map((s) => `<li class="card">${s.image ? imgTag(s.image, { cls: 'card-img', sizes: '(min-width:900px) 30vw, 100vw' }) : ''}<div class="card-b"><h3>${esc(s.name)}</h3>${s.description ? `<p>${esc(s.description)}</p>` : ''}${s.starting_price ? `<p class="price">${esc(s.starting_price)}</p>` : ''}<a class="card-link" href="${esc(cfg.derived.ctaHref)}">Get a quote<span class="sr-only"> for ${esc(s.name)}</span> &rarr;</a></div></li>`).join('')}</ul></div></section>`;

  const work = cfg.before_after.length || cfg.projects.length ? `<section class="sec work" id="work" aria-labelledby="work-h"><div class="wrap"><header class="sec-head"><h2 id="work-h">Before and after</h2><p>Drag the slider to see the difference.</p></header>
${cfg.before_after.length ? `<div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div>` : ''}
${cfg.projects.length ? `<ul class="proj-grid">${cfg.projects.map((p) => `<li><figure>${imgTag(p.image, { cls: 'proj-img', sizes: '(min-width:900px) 25vw, 50vw' })}<figcaption>${esc(p.title)}${p.location ? `<span>${esc(p.location)}</span>` : ''}</figcaption></figure></li>`).join('')}</ul>` : ''}</div></section>` : '';

  const process = cfg.process.length ? `<section class="sec process" id="process" aria-labelledby="proc-h"><div class="wrap"><header class="sec-head"><h2 id="proc-h">How it works</h2></header><ol class="steps">${cfg.process.map((s, i) => `<li><span class="step-n">${esc(s.step || String(i + 1))}</span><h3>${esc(s.title)}</h3>${s.text ? `<p>${esc(s.text)}</p>` : ''}</li>`).join('')}</ol></div></section>` : '';

  const reviews = cfg.reviews.length ? `<section class="sec reviews" id="reviews" aria-labelledby="rev-h"><div class="wrap"><header class="sec-head"><h2 id="rev-h">What customers say</h2>${cfg.rating_summary ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <strong>${esc(ratingLine(cfg))}</strong></p>` : ''}</header><div class="rev-grid">${cfg.reviews.map((r) => reviewCard(r)).join('')}</div></div></section>` : '';

  const fin = financingParts(cfg);
  const financing = fin ? `<section class="financing"><div class="wrap fin-in"><div><h2>${esc(fin.headline)}</h2>${fin.text ? `<p>${esc(fin.text)}</p>` : ''}</div>${fin.link || ctaLink(cfg, 'btn btn-accent', 'Ask about financing')}</div></section>` : '';
  const areas = cfg.service_areas.length ? `<section class="sec areas-sec" id="areas" aria-labelledby="area-h"><div class="wrap"><header class="sec-head"><h2 id="area-h">Areas we serve</h2></header>${areaList(cfg, 'areas chips')}</div></section>` : '';
  const faq = cfg.faqs.length ? `<section class="sec faq-sec" id="faq" aria-labelledby="faq-h"><div class="wrap narrow"><header class="sec-head"><h2 id="faq-h">Frequently asked questions</h2></header>${faqList(cfg)}</div></section>` : '';

  const final = `<section class="final" aria-labelledby="fin-h"><div class="wrap final-in"><div><h2 id="fin-h">Ready for a free quote?</h2><p>Call now or send the form. ${cfg.contact.hours ? esc(cfg.contact.hours) + '.' : ''}</p><p class="final-phone">${phoneLink(cfg)}</p></div>${quoteForm(cfg, { key: 'f', button: cfg.cta.primary, endpoint: opts.formEndpoint })}</div></section>`;

  const footer = `<footer class="ftr"><div class="wrap ftr-in"><div>${brand(cfg)}${cfg.business.tagline ? `<p class="ftr-tag">${esc(cfg.business.tagline)}</p>` : ''}</div><div><h2 class="ftr-h">Contact</h2>${contactList(cfg)}</div>${cfg.service_areas.length ? `<div><h2 class="ftr-h">Areas served</h2><p>${cfg.service_areas.map(esc).join(', ')}</p></div>` : ''}</div><p class="wrap ftr-fine">&copy; ${esc(cfg.business.name)}${cfg.flags.is_sample ? ' (sample site)' : ''}</p></footer>`;

  return `${sampleNote(cfg)}${offer}${header}<main id="main">${heroSec}${badges}${services}${work}${process}${reviews}${financing}${areas}${faq}${final}</main>${footer}${stickyBar(cfg, 'Free quote')}`;
}
