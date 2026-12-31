// Warm family-owned: soft rounded shapes, cream and terracotta, personal tone, owner card with booking.
import { esc } from '../../shared/escape.js';
import {
  imgTag, paras, phoneLink, ctaLink, stars, ratingLine, beforeAfter, faqList, quoteForm, stickyBar, sampleNote,
  brand, navItems, navHtml, menuButton, contactList, areaList, financingParts, reviewCard, highlightWord, orderNav,
} from '../../shared/blocks.js';

/** @param {any} cfg @param {{formEndpoint: string}} opts */
export function render(cfg, opts) {
  const nav = navHtml(orderNav(navItems(cfg, { work: 'Our work', services: 'What we do', areas: 'Where we work' }).filter(([id]) => id !== 'process'), ['services', 'work', 'reviews', 'areas', 'faq']));
  const hero = cfg.hero;
  const owner = cfg.business.owner_name;
  const first = owner ? owner.trim().split(/\s+/)[0] : '';
  const photo = cfg.business.owner_photo;

  const header = `<header class="hdr"><div class="wrap hdr-in">${brand(cfg)}${menuButton()}${nav}<div class="hdr-end">${phoneLink(cfg, 'hdr-phone')}${ctaLink(cfg, 'btn btn-solid')}</div></div></header>`;

  const ownerCard = `<aside class="owner-card" aria-label="${first ? `Talk with ${esc(first)}` : 'Talk with us'}">${photo ? imgTag(photo, { cls: 'oc-photo', eager: true, sizes: '64px' }) : ''}<div><p class="oc-title">${first ? `Talk with ${esc(first)}` : 'Talk with us'}</p><p class="oc-sub">${cfg.contact.hours ? esc(cfg.contact.hours) : 'Quick, friendly answers'}</p></div>${ctaLink(cfg, 'btn btn-small', cfg.cta.booking_url ? 'Book a visit' : cfg.cta.primary)}</aside>`;

  const heroSec = `<section class="hero" aria-labelledby="h1"><div class="wrap hero-in"><div class="hero-copy">
${cfg.booking_status ? `<p class="pill"><span class="dot" aria-hidden="true"></span>${esc(cfg.booking_status)}</p>` : ''}
<h1 id="h1">${highlightWord(hero.headline, hero.highlight, '<span class="hl">', '</span>')}</h1>
${hero.subheadline ? `<p class="hero-sub">${esc(hero.subheadline)}</p>` : ''}
<p class="hero-cta">${ctaLink(cfg, 'btn btn-solid btn-lg')}${cfg.cta.secondary && (cfg.projects.length || cfg.before_after.length) ? `<a class="btn btn-soft btn-lg" href="#work">${esc(cfg.cta.secondary)}</a>` : ''}</p>
${cfg.rating_summary ? `<p class="hero-rate">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}
</div><div class="hero-art">${hero.image ? imgTag(hero.image, { cls: 'hero-img', eager: true, sizes: '(min-width:900px) 45vw, 100vw' }) : ''}${ownerCard}</div></div></section>`;

  const story = owner || cfg.business.story ? `<section class="sec story" aria-labelledby="story-h"><div class="wrap story-in">${photo ? `<div class="story-photo">${imgTag(photo, { sizes: '(min-width:900px) 30vw, 80vw' })}</div>` : ''}<div><p class="kicker">${first ? `Meet ${esc(first)}` : 'Our story'}</p><h2 id="story-h">${first ? `Hi, I'm ${esc(first)}.` : `About ${esc(cfg.business.name)}`}</h2>${cfg.business.story ? paras(cfg.business.story) : (cfg.business.tagline ? `<p>${esc(cfg.business.tagline)}</p>` : '')}${cfg.stats.length ? `<ul class="chips stat-chips">${cfg.stats.map((s) => `<li><strong>${esc(s.value)}</strong> ${esc(s.label)}</li>`).join('')}</ul>` : ''}</div></div></section>` : (cfg.stats.length ? `<section class="sec story"><div class="wrap"><ul class="chips">${cfg.stats.map((s) => `<li><strong>${esc(s.value)}</strong> ${esc(s.label)}</li>`).join('')}</ul></div></section>` : '');

  const services = `<section class="sec services" id="services" aria-labelledby="svc-h"><div class="wrap"><header class="sec-head"><p class="kicker">What we do</p><h2 id="svc-h">Projects we love taking on</h2></header>
<ul class="cards">${cfg.services.map((s) => `<li class="card">${s.image ? imgTag(s.image, { cls: 'card-img', sizes: '(min-width:900px) 30vw, 100vw' }) : ''}<h3>${esc(s.name)}</h3>${s.description ? `<p>${esc(s.description)}</p>` : ''}${s.starting_price ? `<p class="price">${esc(s.starting_price)}</p>` : ''}</li>`).join('')}</ul></div></section>`;

  const work = cfg.projects.length || cfg.before_after.length ? `<section class="sec work" id="work" aria-labelledby="work-h"><div class="wrap"><header class="sec-head"><p class="kicker">Recent projects</p><h2 id="work-h">Homes we've helped with</h2></header>
${cfg.projects.length ? `<ul class="proj-grid">${cfg.projects.map((p) => `<li><figure>${imgTag(p.image, { cls: 'proj-img', sizes: '(min-width:900px) 33vw, 100vw' })}<figcaption><strong>${esc(p.title)}</strong>${p.location ? `<span>${esc(p.location)}</span>` : ''}${p.summary ? `<span>${esc(p.summary)}</span>` : ''}</figcaption></figure></li>`).join('')}</ul>` : ''}
${cfg.before_after.length ? `<div class="ba-grid">${cfg.before_after.map(beforeAfter).join('')}</div>` : ''}</div></section>` : '';

  const reviews = cfg.reviews.length ? `<section class="sec reviews" id="reviews" aria-labelledby="rev-h"><div class="wrap"><header class="sec-head"><p class="kicker">Kind words</p><h2 id="rev-h">What neighbours say</h2>${cfg.rating_summary ? `<p class="rating-line">${stars(cfg.rating_summary.rating)} <span>${esc(ratingLine(cfg))}</span></p>` : ''}</header><div class="rev-grid">${cfg.reviews.map((r) => reviewCard(r)).join('')}</div></div></section>` : '';

  const why = cfg.why_us.length ? `<section class="sec why" aria-labelledby="why-h"><div class="wrap"><header class="sec-head"><p class="kicker">Why homeowners choose us</p><h2 id="why-h">The way we work</h2></header><ul class="why-grid">${cfg.why_us.map((w, i) => `<li><span class="why-n" aria-hidden="true">${i + 1}</span><h3>${esc(w.title)}</h3>${w.text ? `<p>${esc(w.text)}</p>` : ''}</li>`).join('')}</ul></div></section>` : '';

  const process = cfg.process.length ? `<section class="sec process" id="process" aria-labelledby="proc-h"><div class="wrap"><header class="sec-head"><p class="kicker">How it goes</p><h2 id="proc-h">From first call to finished room</h2></header><ol class="steps">${cfg.process.map((s, i) => `<li><span class="why-n" aria-hidden="true">${esc(s.step || String(i + 1))}</span><h3>${esc(s.title)}</h3>${s.text ? `<p>${esc(s.text)}</p>` : ''}</li>`).join('')}</ol></div></section>` : '';

  const fin = financingParts(cfg);
  const financing = fin ? `<section class="financing"><div class="wrap fin-in"><div><h2>${esc(fin.headline)}</h2>${fin.text ? `<p>${esc(fin.text)}</p>` : ''}</div>${fin.link}</div></section>` : '';
  const areas = cfg.service_areas.length ? `<section class="sec areas-sec" id="areas" aria-labelledby="area-h"><div class="wrap"><header class="sec-head"><p class="kicker">Where we work</p><h2 id="area-h">Proud to serve ${esc(cfg.city)} and nearby</h2></header>${areaList(cfg, 'areas chips')}</div></section>` : '';
  const faq = cfg.faqs.length ? `<section class="sec faq-sec" id="faq" aria-labelledby="faq-h"><div class="wrap narrow"><header class="sec-head"><p class="kicker">Good questions</p><h2 id="faq-h">Things people ask us</h2></header>${faqList(cfg)}</div></section>` : '';

  const book = `<section class="book" id="quote" aria-labelledby="quote-h"><div class="wrap book-in"><div><p class="kicker light">Book a visit</p><h2 id="quote-h">${first ? `Let's talk about your home` : 'Let us take a look at your project'}</h2><p>${first ? `${esc(first)} will` : 'We will'} get back to you personally, usually the same day.</p>${cfg.cta.booking_url ? `<p>${ctaLink(cfg, 'btn btn-light', 'Pick a time')}</p>` : ''}<p class="book-phone">Or call ${phoneLink(cfg)}</p></div>${quoteForm(cfg, { key: 'q1', button: cfg.cta.primary, endpoint: opts.formEndpoint })}</div></section>`;

  const footer = `<footer class="ftr"><div class="wrap ftr-in"><div>${brand(cfg)}${cfg.business.tagline ? `<p class="ftr-tag">${esc(cfg.business.tagline)}</p>` : ''}</div><div><h2 class="ftr-h">Get in touch</h2>${contactList(cfg)}</div>${cfg.service_areas.length ? `<div><h2 class="ftr-h">Where we work</h2><p>${cfg.service_areas.map(esc).join(', ')}</p></div>` : ''}</div><p class="wrap ftr-fine">&copy; ${esc(cfg.business.name)}${cfg.flags.is_sample ? ' (sample site)' : ''}</p></footer>`;

  return `${sampleNote(cfg)}${header}<main id="main">${heroSec}${story}${services}${work}${reviews}${why}${process}${financing}${areas}${faq}${book}</main>${footer}${stickyBar(cfg, cfg.cta.primary)}`;
}
