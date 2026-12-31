// Minimal architectural: white space, thin lines, geometric sans, town pills, floating stat cards, black pill buttons.
import { esc } from '../../shared/escape.js';
import {
  imgTag, phoneLink, ctaLink, stars, ratingLine, beforeAfter, faqList, quoteForm, stickyBar, sampleNote,
  brand, navItems, navHtml, menuButton, contactList, areaList, financingParts, reviewCard, highlightWord, num, orderNav,
} from '../../shared/blocks.js';

/** @param {any} cfg @param {{formEndpoint: string}} opts */
export function render(cfg, opts) {
  const nav = navHtml(orderNav(navItems(cfg, { work: 'Works', process: 'Process' }), ['services', 'work', 'process', 'reviews', 'faq', 'areas']));
  const hero = cfg.hero;
  const towns = cfg.service_areas.slice(0, 5);
  const withImg = Boolean(hero.image);
  const stat0 = withImg ? cfg.stats[0] : undefined;
  const restStats = withImg ? cfg.stats.slice(1) : cfg.stats;

  const header = `<header class="hdr"><div class="wrap hdr-in">${brand(cfg)}${menuButton()}${nav}<div class="hdr-end">${phoneLink(cfg, 'hdr-phone')}${ctaLink(cfg, 'btn btn-pill')}</div></div></header>`;

  const floats = [
    cfg.rating_summary && withImg ? `<div class="float f1"><span class="f-val">${esc(String(cfg.rating_summary.rating))}</span>${stars(cfg.rating_summary.rating)}<span class="f-lab">${esc(ratingLine(cfg))}</span></div>` : '',
    stat0 ? `<div class="float f2"><span class="f-val">${esc(stat0.value)}</span><span class="f-lab">${esc(stat0.label)}</span></div>` : '',
  ].join('');

  const heroSec = `<section class="hero" aria-labelledby="h1"><div class="wrap">
${towns.length ? `<ul class="pills" aria-label="Areas we serve">${towns.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
<h1 id="h1">${highlightWord(hero.headline, hero.highlight, '<span class="soft">', '</span>')}</h1>
<div class="hero-row">${hero.subheadline ? `<p class="hero-sub">${esc(hero.subheadline)}</p>` : '<span></span>'}<p class="hero-cta">${ctaLink(cfg, 'btn btn-pill btn-lg')}${cfg.projects.length || cfg.before_after.length ? `<a class="link-arrow" href="#work">${esc(cfg.cta.secondary || 'View works')}</a>` : ''}</p></div>
${cfg.rating_summary && !withImg ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}
${hero.image ? `<div class="hero-fig">${imgTag(hero.image, { cls: 'hero-img', eager: true, sizes: '100vw' })}${floats}</div>` : ''}
</div></section>`;

  const stats = restStats.length ? `<section class="stats" aria-label="At a glance"><dl class="wrap stats-in">${restStats.map((s) => `<div><dd>${esc(s.value)}</dd><dt>${esc(s.label)}</dt></div>`).join('')}</dl></section>` : '';

  const services = `<section class="sec services" id="services" aria-labelledby="svc-h"><div class="wrap split"><header class="sec-head"><p class="label">Services</p><h2 id="svc-h">What we do</h2></header>
<ol class="svc-list">${cfg.services.map((s, i) => `<li><span class="n">${num(i)}</span><h3>${esc(s.name)}</h3><p>${esc(s.description || '')}</p>${s.starting_price ? `<span class="svc-price">${esc(s.starting_price)}</span>` : ''}</li>`).join('')}</ol></div></section>`;

  const work = cfg.projects.length || cfg.before_after.length ? `<section class="sec work" id="work" aria-labelledby="work-h"><div class="wrap"><header class="sec-head"><p class="label">Selected works</p><h2 id="work-h">Recent projects</h2></header>
${cfg.projects.length ? `<ul class="works">${cfg.projects.map((p, i) => `<li class="w${i % 4}"><figure>${imgTag(p.image, { cls: 'w-img', sizes: '(min-width:900px) 50vw, 100vw' })}<figcaption><span>${esc(p.title)}</span>${p.location ? `<span class="loc">${esc(p.location)}</span>` : ''}</figcaption></figure></li>`).join('')}</ul>` : ''}
${cfg.before_after.length ? `<div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div>` : ''}</div></section>` : '';

  const process = cfg.process.length ? `<section class="sec process" id="process" aria-labelledby="proc-h"><div class="wrap"><header class="sec-head"><p class="label">Process</p><h2 id="proc-h">How we work</h2></header><ol class="steps">${cfg.process.map((s, i) => `<li><span class="n">${esc(s.step || num(i))}</span><h3>${esc(s.title)}</h3>${s.text ? `<p>${esc(s.text)}</p>` : ''}</li>`).join('')}</ol></div></section>` : '';

  const reviews = cfg.reviews.length ? `<section class="sec reviews" id="reviews" aria-labelledby="rev-h"><div class="wrap"><header class="sec-head"><p class="label">Reviews</p><h2 id="rev-h">In their words</h2>${cfg.rating_summary ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}</header><div class="rev-grid">${cfg.reviews.map((r) => reviewCard(r)).join('')}</div></div></section>` : '';

  const fin = financingParts(cfg);
  const financing = fin ? `<section class="financing"><div class="wrap fin-in"><div><p class="label">Financing</p><h2>${esc(fin.headline)}</h2>${fin.text ? `<p>${esc(fin.text)}</p>` : ''}</div>${fin.link}</div></section>` : '';
  const faq = cfg.faqs.length ? `<section class="sec faq-sec" id="faq" aria-labelledby="faq-h"><div class="wrap split"><header class="sec-head"><p class="label">FAQ</p><h2 id="faq-h">Questions</h2></header>${faqList(cfg)}</div></section>` : '';
  const areas = cfg.service_areas.length ? `<section class="sec areas-sec" id="areas" aria-labelledby="area-h"><div class="wrap split"><header class="sec-head"><p class="label">Areas</p><h2 id="area-h">Where we work</h2></header><div>${areaList(cfg, 'pills')}</div></div></section>` : '';

  const contact = `<section class="sec contact" id="quote" aria-labelledby="quote-h"><div class="wrap split"><header class="sec-head"><p class="label">Contact</p><h2 id="quote-h">Start a conversation</h2>${contactList(cfg)}${cfg.cta.booking_url ? `<p class="book">${ctaLink(cfg, 'btn btn-pill', 'Book a call')}</p>` : ''}</header>${quoteForm(cfg, { key: 'q1', button: cfg.cta.primary, endpoint: opts.formEndpoint })}</div></section>`;

  const footer = `<footer class="ftr"><div class="wrap ftr-in">${brand(cfg)}<p>${esc(cfg.city)}, ${esc(cfg.state)}</p><p>${phoneLink(cfg)}</p></div><p class="wrap ftr-fine">&copy; ${esc(cfg.business.name)}${cfg.flags.is_sample ? ' (sample site)' : ''}</p></footer>`;

  return `${sampleNote(cfg)}${header}<main id="main">${heroSec}${stats}${services}${work}${process}${reviews}${financing}${faq}${areas}${contact}</main>${footer}${stickyBar(cfg, cfg.cta.primary)}`;
}
