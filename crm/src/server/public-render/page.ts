import {
  cleanBrand,
  esc,
  safeHref,
  shell,
  type Brand,
  type Shell
} from '@/lib/public-surface/html';
import type { PublicForm } from '../forms/public';
import type { Block, FooterBlock } from '../pages/blocks';
import { renderForm } from './form';

// SPEC-5-05: a landing page is rendered server side from its frozen blocks. One column, no script.

export type PageAsset = { id: string; width: number; height: number; alt: string };
export type PageRenderInput = {
  tenantSlug: string;
  pageSlug: string;
  baseUrl: string;
  seoTitle: string | null;
  seoDescription: string | null;
  noindex: boolean;
  brandColor: string | null;
  blocks: Block[];
  assets: PageAsset[];
  /** Resolved published forms by id. A missing entry renders the "form not available" fallback. */
  forms: Map<string, PublicForm | null>;
  renderToken: (formId: string) => string;
  bookingAvailable: boolean;
  /** SPEC-5-06: FORM_UPLOADS_ENABLED; file fields are hidden when off or absent. */
  uploads?: boolean;
};

export function pageUrl(i: Pick<PageRenderInput, 'baseUrl' | 'tenantSlug' | 'pageSlug'>): string {
  return `${i.baseUrl.replace(/\/$/, '')}/p/${i.tenantSlug}/${i.pageSlug}`;
}

export function brandFor(color: string | null): Brand {
  return cleanBrand(color ? { accent: color } : undefined);
}

export function renderLandingPage(i: PageRenderInput): Shell {
  const footer = i.blocks.find((b): b is FooterBlock => b.type === 'footer');
  const phone = footer?.phone ?? '';
  const tel = phone ? `tel:${phone.replace(/[^0-9+]/g, '')}` : '';
  const hasForm = i.blocks.some((b) => b.type === 'form');
  const bookingHref = `/book/${i.tenantSlug}`;
  const url = pageUrl(i);
  const asset = (id?: string) => i.assets.find((a) => a.id === id);

  const parts = i.blocks.map((b) => {
    switch (b.type) {
      case 'hero': {
        const a = asset(b.imageAssetId);
        const href =
          b.ctaTarget === 'phone' ? tel : b.ctaTarget === 'booking' ? bookingHref : '#quote';
        return (
          `<header><h1>${esc(b.headline)}</h1>${b.subhead ? `<p>${esc(b.subhead)}</p>` : ''}` +
          (a
            ? `<img src="/p/${esc(i.tenantSlug)}/${esc(i.pageSlug)}/assets/${esc(a.id)}" width="${a.width}" height="${a.height}" alt="${esc(a.alt)}">`
            : '') +
          (href
            ? `<p><a class="btn" href="${esc(safeHref(href))}">${esc(b.ctaLabel)}</a></p>`
            : '') +
          `</header>`
        );
      }
      case 'proof':
        return (
          `<section aria-labelledby="proof-h"><h2 id="proof-h">What customers say</h2>` +
          b.items
            .map(
              (it) =>
                `<div class="card"><p>${esc(it.text)}</p>${it.source ? `<p class="note">${esc(it.source)}</p>` : ''}</div>`
            )
            .join('') +
          `</section>`
        );
      case 'form': {
        const f = i.forms.get(b.formId);
        return (
          `<section id="quote" aria-labelledby="form-h"><h2 id="form-h">Request a quote</h2>` +
          (f
            ? renderForm(f, {
                action: `/f/${i.tenantSlug}/${f.slug}/submit`,
                renderToken: i.renderToken(f.formId),
                pageUrl: url,
                uploads: i.uploads === true
              })
            : `<p class="card">This form is not available right now.${phone ? ` Please call us on <a href="${esc(tel)}">${esc(phone)}</a>.` : ''}</p>`) +
          `</section>`
        );
      }
      case 'booking':
        return `<section aria-labelledby="book-h"><h2 id="book-h">Book a time</h2><p><a class="btn" href="${esc(bookingHref)}">${esc(b.label)}</a></p></section>`;
      case 'text':
        return `<section><h2>${esc(b.heading)}</h2><p>${esc(b.body)}</p></section>`;
      case 'footer':
        return (
          `<footer><p><strong>${esc(b.businessName)}</strong></p>` +
          (b.address ? `<p>${esc(b.address)}</p>` : '') +
          (b.phone ? `<p><a href="${esc(tel)}">${esc(b.phone)}</a></p>` : '') +
          (b.licenseLine ? `<p class="note">${esc(b.licenseLine)}</p>` : '') +
          `<p><a href="${esc(safeHref(b.privacyUrl))}">Privacy Policy</a> · <a href="${esc(safeHref(b.termsUrl))}">Terms</a></p></footer>`
        );
    }
  });

  const bar =
    tel || hasForm || i.bookingAvailable
      ? `<nav class="bar" aria-label="Contact">${tel ? `<a class="btn" href="${esc(tel)}">Call us</a>` : ''}${
          hasForm ? `<a class="btn" href="#quote">Get a quote</a>` : ''
        }</nav>`
      : '';
  const title = i.seoTitle ?? footer?.businessName ?? 'Page';
  return shell({
    title,
    description: i.seoDescription ?? undefined,
    noindex: i.noindex,
    brand: brandFor(i.brandColor),
    body: `<main>${parts.join('')}</main>${bar}`
  });
}
