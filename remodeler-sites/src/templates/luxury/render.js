// Luxury design-build: editorial, calm, image-led. Style idea only; all markup, CSS and copy are original.
import { esc } from '../../shared/escape.js';
import {
  imgTag, paras, phoneLink, ctaLink, stars, ratingLine, beforeAfter, faqList, quoteForm, stickyBar, sampleNote,
  brand, navItems, navHtml, menuButton, contactList, areaList, financingParts, reviewCard, highlightWord, num, orderNav,
} from '../../shared/blocks.js';

/** @param {any} cfg @param {{formEndpoint: string}} opts */
export function render(cfg, opts) {
  const nav = navHtml(orderNav(navItems(cfg, { work: 'Projects', process: 'Process' }), ['work', 'services', 'process', 'reviews', 'areas', 'faq']));
  const hero = cfg.hero;
  const lead = cfg.projects[0];
  const intro = (cfg.business.story || '').split(/\n\s*\n/)[0] || cfg.business.tagline || '';
  const owner = cfg.business.owner_name;

  const header = `<header class="hdr"><div class="hdr-in">${brand(cfg)}${menuButton()}${nav}<div class="hdr-end">${phoneLink(cfg, 'hdr-phone')}${ctaLink(cfg, 'btn btn-line')}</div></div></header>`;

  const heroSec = `<section class="hero" aria-labelledby="h1">
${hero.image ? imgTag(hero.image, { cls: 'hero-img', eager: true, sizes: '100vw' }) : ''}
<div class="hero-scrim"></div>
<div class="wrap hero-copy">
${hero.badge ? `<p class="eyebrow">${esc(hero.badge)}</p>` : ''}
<h1 id="h1">${highlightWord(hero.headline, hero.highlight, '<em>', '</em>')}</h1>
${hero.subheadline ? `<p class="hero-sub">${esc(hero.subheadline)}</p>` : ''}
<p class="hero-cta">${ctaLink(cfg, 'btn btn-quiet', `${cfg.cta.primary}`)}<span class="hero-or">or call ${phoneLink(cfg)}</span></p>
</div>
${lead ? `<p class="hero-cap wrap"><span>Featured project</span> ${esc(lead.title)}${lead.location ? `, ${esc(lead.location)}` : ''}</p>` : ''}
</section>`;

  const introSec = intro ? `<section class="intro"><div class="wrap narrow"><p class="eyebrow dark">${esc(cfg.business.name)}${owner ? ` · ${esc(owner)}` : ''}</p><p class="statement">${esc(intro)}</p>
${cfg.stats.length ? `<dl class="stats">${cfg.stats.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}</dl>` : ''}</div></section>` : (cfg.stats.length ? `<section class="intro"><div class="wrap narrow"><dl class="stats">${cfg.stats.map((s) => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value)}</dd></div>`).join('')}</dl></div></section>` : '');

  const projects = cfg.projects.length ? `<section class="work" id="work" aria-labelledby="work-h"><div class="wrap"><header class="sec-head"><p class="eyebrow dark">Selected projects</p><h2 id="work-h">Recent work in ${esc(cfg.city)} and beyond</h2></header></div>
${cfg.projects.map((p, i) => `<article class="case"><figure>${imgTag(p.image, { cls: 'case-img', sizes: '100vw' })}</figure><div class="wrap case-cap"><span class="case-n">${num(i)}</span><h3>${esc(p.title)}</h3><p class="case-meta">${p.location ? esc(p.location) : ''}</p>${p.summary ? `<p class="case-sum">${esc(p.summary)}</p>` : ''}</div></article>`).join('')}
${cfg.before_after.length ? `<div class="wrap ba-wrap"><p class="eyebrow dark">Transformations</p><div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div></div>` : ''}</section>` : (cfg.before_after.length ? `<section class="work" id="work"><div class="wrap ba-wrap"><p class="eyebrow dark">Transformations</p><div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div></div></section>` : '');

  const services = `<section class="services" id="services" aria-labelledby="svc-h"><div class="wrap"><header class="sec-head"><p class="eyebrow dark">Services</p><h2 id="svc-h">What we design and build</h2></header>
<ol class="svc-list">${cfg.services.map((s, i) => `<li><span class="svc-n">${num(i)}</span><h3>${esc(s.name)}</h3><p>${esc(s.description || '')}</p>${s.starting_price ? `<p class="svc-price">${esc(s.starting_price)}</p>` : ''}</li>`).join('')}</ol></div></section>`;

  const process = cfg.process.length ? `<section class="process" id="process" aria-labelledby="proc-h"><div class="wrap"><header class="sec-head"><p class="eyebrow">Design process</p><h2 id="proc-h">How a project unfolds</h2></header>
<ol class="steps">${cfg.process.map((s, i) => `<li><span class="step-n">${esc(s.step || num(i))}</span><h3>${esc(s.title)}</h3>${s.text ? `<p>${esc(s.text)}</p>` : ''}</li>`).join('')}</ol></div></section>` : '';

  const materials = cfg.materials.length ? `<section class="materials" aria-labelledby="mat-h"><div class="wrap"><header class="sec-head"><p class="eyebrow dark">Materials and finishes</p><h2 id="mat-h">Chosen with care</h2></header>
<dl class="mat-list">${cfg.materials.map((m) => `<div><dt>${esc(m.name)}</dt>${m.text ? `<dd>${esc(m.text)}</dd>` : ''}</div>`).join('')}</dl></div></section>` : '';

  const [first, ...rest] = cfg.reviews;
  const reviews = first ? `<section class="reviews" id="reviews" aria-labelledby="rev-h"><div class="wrap"><header class="sec-head"><p class="eyebrow dark">Kind words</p><h2 id="rev-h">Clients on working with us</h2>${cfg.rating_summary ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}</header>
${reviewCard(first, 'review review-lg')}${rest.length ? `<div class="review-grid">${rest.map((r) => reviewCard(r)).join('')}</div>` : ''}</div></section>` : '';

  const fin = financingParts(cfg);
  const financing = fin ? `<section class="financing"><div class="wrap fin-in"><div><h2>${esc(fin.headline)}</h2>${fin.text ? `<p>${esc(fin.text)}</p>` : ''}</div>${fin.link}</div></section>` : '';

  const areas = cfg.service_areas.length ? `<section class="areas-sec" id="areas" aria-labelledby="area-h"><div class="wrap narrow"><p class="eyebrow dark">Service area</p><h2 id="area-h">Serving ${esc(cfg.city)}, ${esc(cfg.state)} and nearby</h2>${areaList(cfg)}</div></section>` : '';
  const faq = cfg.faqs.length ? `<section class="faq-sec" id="faq" aria-labelledby="faq-h"><div class="wrap narrow"><p class="eyebrow dark">Questions</p><h2 id="faq-h">Before we begin</h2>${faqList(cfg)}</div></section>` : '';

  const consult = `<section class="consult" id="quote" aria-labelledby="quote-h"><div class="wrap consult-in"><div><p class="eyebrow">Consultation</p><h2 id="quote-h">Start a project</h2><p>Tell us a little about your home and what you have in mind. ${owner ? esc(owner) : 'We'} will reply personally.</p>${cfg.cta.booking_url ? `<p>${ctaLink(cfg, 'btn btn-quiet', 'Book a consultation')}</p>` : ''}<p class="consult-phone">${phoneLink(cfg)}</p></div>
${quoteForm(cfg, { key: 'q1', compact: true, button: 'Send enquiry', endpoint: opts.formEndpoint })}</div></section>`;

  const footer = `<footer class="ftr"><div class="wrap ftr-in"><div>${brand(cfg)}${cfg.business.tagline ? `<p class="ftr-tag">${esc(cfg.business.tagline)}</p>` : ''}</div><div><h2 class="ftr-h">Contact</h2>${contactList(cfg)}</div>${cfg.service_areas.length ? `<div><h2 class="ftr-h">Serving</h2><p>${cfg.service_areas.map(esc).join(', ')}</p></div>` : ''}</div><p class="wrap ftr-fine">&copy; ${esc(cfg.business.name)}${cfg.flags.is_sample ? ' (sample site)' : ''}</p></footer>`;

  return `${sampleNote(cfg)}${header}<main id="main">${heroSec}${introSec}${projects}${services}${process}${materials}${reviews}${financing}${areas}${faq}${consult}</main>${footer}${stickyBar(cfg, 'Start a project')}`;
}
