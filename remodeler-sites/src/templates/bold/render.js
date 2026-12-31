// Bold modern contractor: blueprint grid, huge condensed headline, mono labels, numbered stages.
import { esc } from '../../shared/escape.js';
import {
  imgTag, phoneLink, ctaLink, stars, ratingLine, beforeAfter, faqList, quoteForm, stickyBar, sampleNote,
  brand, navItems, navHtml, menuButton, contactList, areaList, financingParts, reviewCard, highlightWord, num, orderNav,
} from '../../shared/blocks.js';

/** @param {any} cfg @param {{formEndpoint: string}} opts */
export function render(cfg, opts) {
  const nav = navHtml(orderNav(navItems(cfg, { work: 'Projects', process: 'Stages', reviews: 'Reviews', areas: 'Areas' }), ['services', 'work', 'process', 'reviews', 'areas', 'faq']));
  const hero = cfg.hero;
  const feat = cfg.projects[0];
  const bid = cfg.cta.primary;

  const header = `<header class="hdr"><div class="wrap hdr-in">${brand(cfg)}${menuButton()}${nav}<div class="hdr-end">${phoneLink(cfg, 'hdr-phone', `<span class="mono">CALL</span> ${esc(cfg.contact.phone.display)}`)}${ctaLink(cfg, 'btn btn-solid')}</div></div></header>`;

  const factsRows = (/** @type {any} */ p) => {
    const rows = p.facts && p.facts.length ? p.facts : [...(p.location ? [{ label: 'Location', value: p.location }] : []), ...(p.summary ? [{ label: 'Scope', value: p.summary }] : [])];
    return rows.length ? `<dl class="facts">${rows.map((/** @type {any} */ f) => `<div><dt class="mono">${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : '';
  };

  const heroCard = feat ? `<aside class="hero-card" aria-label="Featured project">${imgTag(feat.image, { cls: 'hc-img', eager: true, sizes: '(min-width:900px) 40vw, 100vw' })}<div class="hc-body"><p class="mono">FEATURED BUILD</p><h2 class="hc-title">${esc(feat.title)}</h2>${factsRows(feat)}</div></aside>`
    : (hero.image ? `<div class="hero-card">${imgTag(hero.image, { cls: 'hc-img', eager: true, sizes: '(min-width:900px) 40vw, 100vw' })}</div>` : '');

  const heroSec = `<section class="hero" aria-labelledby="h1"><div class="wrap hero-in"><div class="hero-copy">
<p class="mono tag">${hero.badge ? esc(hero.badge) : `${esc(cfg.city)}, ${esc(cfg.state)}`}</p>
<h1 id="h1">${highlightWord(hero.headline, hero.highlight, '<mark>', '</mark>')}</h1>
${hero.subheadline ? `<p class="hero-sub">${esc(hero.subheadline)}</p>` : ''}
<p class="hero-cta">${ctaLink(cfg, 'btn btn-solid btn-lg')}${cfg.cta.secondary && (cfg.projects.length || cfg.before_after.length) ? `<a class="btn btn-outline btn-lg" href="#work">${esc(cfg.cta.secondary)}</a>` : ''}</p>
${cfg.rating_summary ? `<p class="hero-rate">${stars(cfg.rating_summary.rating)} <span class="mono">${esc(ratingLine(cfg))}</span></p>` : ''}
</div>${heroCard}</div></section>`;

  const strip = cfg.process.length ? `<section class="strip" aria-label="Build stages"><ol class="wrap strip-in">${cfg.process.map((s, i) => `<li><span class="mono">${esc(s.step || num(i))}</span> ${esc(s.title)}</li>`).join('')}</ol></section>` : '';

  const services = `<section class="sec services" id="services" aria-labelledby="svc-h"><div class="wrap"><header class="sec-head"><p class="mono">// WHAT WE BUILD</p><h2 id="svc-h">Services</h2></header>
<ol class="svc-list">${cfg.services.map((s, i) => `<li><span class="mono svc-n">${num(i)}</span><h3>${esc(s.name)}</h3><p>${esc(s.description || '')}</p>${s.starting_price ? `<p class="svc-price mono">${esc(s.starting_price)}</p>` : ''}</li>`).join('')}</ol></div></section>`;

  const more = cfg.projects.slice(1);
  const work = cfg.projects.length || cfg.before_after.length ? `<section class="sec work" id="work" aria-labelledby="work-h"><div class="wrap"><header class="sec-head"><p class="mono">// RECENT BUILDS</p><h2 id="work-h">Projects</h2></header>
${feat ? `<article class="feature"><div class="feature-img">${imgTag(feat.image, { sizes: '(min-width:900px) 60vw, 100vw' })}</div><div class="feature-body"><p class="mono">FEATURED PROJECT</p><h3>${esc(feat.title)}</h3>${factsRows(feat)}${ctaLink(cfg, 'btn btn-yellow')}</div></article>` : ''}
${more.length ? `<ul class="grid3">${more.map((p) => `<li><figure>${imgTag(p.image, { sizes: '(min-width:900px) 33vw, 100vw' })}<figcaption><strong>${esc(p.title)}</strong>${p.location ? `<span class="mono">${esc(p.location)}</span>` : ''}</figcaption></figure></li>`).join('')}</ul>` : ''}
${cfg.before_after.length ? `<div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div>` : ''}</div></section>` : '';

  const stats = cfg.stats.length ? `<section class="stats" aria-label="By the numbers"><dl class="wrap stats-in">${cfg.stats.map((s) => `<div><dd>${esc(s.value)}</dd><dt class="mono">${esc(s.label)}</dt></div>`).join('')}</dl></section>` : '';

  const process = cfg.process.length ? `<section class="sec process" id="process" aria-labelledby="proc-h"><div class="wrap"><header class="sec-head"><p class="mono">// HOW A BUILD RUNS</p><h2 id="proc-h">Build stages</h2></header>
<ol class="stages">${cfg.process.map((s, i) => `<li><span class="stage-n">${esc(s.step || num(i))}</span><h3>${esc(s.title)}</h3>${s.text ? `<p>${esc(s.text)}</p>` : ''}</li>`).join('')}</ol></div></section>` : '';

  const reviews = cfg.reviews.length ? `<section class="sec reviews" id="reviews" aria-labelledby="rev-h"><div class="wrap"><header class="sec-head"><p class="mono">// FROM CLIENTS</p><h2 id="rev-h">Reviews</h2>${cfg.rating_summary ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <span class="mono">${esc(ratingLine(cfg))}</span></p>` : ''}</header>
<div class="rev-grid">${cfg.reviews.map((r) => reviewCard(r)).join('')}</div></div></section>` : '';

  const fin = financingParts(cfg);
  const financing = fin ? `<section class="financing"><div class="wrap fin-in"><div><p class="mono">// FINANCING</p><h2>${esc(fin.headline)}</h2>${fin.text ? `<p>${esc(fin.text)}</p>` : ''}</div>${fin.link}</div></section>` : '';

  const areas = cfg.service_areas.length ? `<section class="sec areas-sec" id="areas" aria-labelledby="area-h"><div class="wrap"><header class="sec-head"><p class="mono">// COVERAGE</p><h2 id="area-h">Service areas</h2></header>${areaList(cfg)}</div></section>` : '';
  const faq = cfg.faqs.length ? `<section class="sec faq-sec" id="faq" aria-labelledby="faq-h"><div class="wrap narrow"><header class="sec-head"><p class="mono">// ANSWERS</p><h2 id="faq-h">FAQ</h2></header>${faqList(cfg)}</div></section>` : '';

  const quote = `<section class="quote" id="quote" aria-labelledby="quote-h"><div class="wrap quote-in"><div><p class="mono">// NEXT STEP</p><h2 id="quote-h">${esc(bid)}</h2><p>Send the basics. We reply with next steps${cfg.contact.hours ? ` (${esc(cfg.contact.hours)})` : ''}.</p>${cfg.cta.booking_url ? `<p>${ctaLink(cfg, 'btn btn-solid', 'Book a call')}</p>` : ''}<p class="q-phone">${phoneLink(cfg)}</p></div>${quoteForm(cfg, { key: 'q1', button: bid, endpoint: opts.formEndpoint })}</div></section>`;

  const footer = `<footer class="ftr"><div class="wrap ftr-in"><div>${brand(cfg)}${cfg.business.tagline ? `<p class="ftr-tag">${esc(cfg.business.tagline)}</p>` : ''}</div><div><h2 class="mono ftr-h">Contact</h2>${contactList(cfg)}</div>${cfg.service_areas.length ? `<div><h2 class="mono ftr-h">Serving</h2><p>${cfg.service_areas.map(esc).join(' / ')}</p></div>` : ''}</div><p class="wrap ftr-fine mono">&copy; ${esc(cfg.business.name)}${cfg.flags.is_sample ? ' (SAMPLE SITE)' : ''}</p></footer>`;

  return `${sampleNote(cfg)}${header}<main id="main">${heroSec}${strip}${services}${work}${stats}${process}${reviews}${financing}${areas}${faq}${quote}</main>${footer}${stickyBar(cfg, bid)}`;
}
