import { createHash } from 'node:crypto';

// Server-side HTML for public surfaces (SPEC-5-04, 5-05, 5-07). Pages are plain HTML with one inline
// stylesheet and no script, so they read without JavaScript, call no other origin and stay light.
// Every dynamic value goes through esc(); there is no way to pass raw HTML in.

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]!);
}

const SAFE_HREF =
  /^(https:\/\/[^\s"'<>]+|tel:\+?[0-9()\-.\s]{3,30}|mailto:[^\s"'<>]+|\/[^\s"'<>]*|#[A-Za-z][\w-]{0,40})$/;

/** Only https, tel, mailto, same-site paths and same-page anchors (`#quote`). Anything else (javascript:, data:, http:) becomes '#'. */
export function safeHref(href: string): string {
  return SAFE_HREF.test(href.trim()) && !href.startsWith('//') ? href.trim() : '#';
}

export type Brand = { accent: string; ink: string; bg: string; onAccent: string };

/** Default Kynetic tokens: espresso on warm white, burnt orange darkened to pass 4.5:1 with white text. */
export const DEFAULT_BRAND: Brand = {
  accent: '#B34D14',
  ink: '#281F1C',
  bg: '#FAF8F5',
  onAccent: '#FFFFFF'
};

const HEX = /^#[0-9a-f]{6}$/i;
export function cleanBrand(b: Partial<Brand> | undefined): Brand {
  const out = { ...DEFAULT_BRAND };
  for (const k of Object.keys(out) as (keyof Brand)[]) {
    const v = b?.[k];
    if (typeof v === 'string' && HEX.test(v)) out[k] = v;
  }
  return out;
}

export function baseCss(brand: Brand): string {
  return `
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-padding-bottom:96px}
body{overflow-wrap:anywhere;margin:0;background:${brand.bg};color:${brand.ink};font:1rem/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:40rem;margin:0 auto;padding:1.25rem 1rem 6rem}
h1{font-size:1.75rem;line-height:1.2;margin:0 0 .5rem}
h2{font-size:1.25rem;line-height:1.3;margin:1.75rem 0 .5rem}
p{margin:.5rem 0}
a{color:${brand.accent};text-underline-offset:.15em}
a:not(.btn){display:inline-block;min-height:24px;line-height:1.5}
:focus-visible{outline:3px solid ${brand.ink};outline-offset:2px}
label,legend{display:block;font-weight:600;margin:1rem 0 .25rem}
.hint{font-weight:400;font-size:.9rem;margin:0 0 .25rem}
input[type=text],input[type=tel],input[type=email],textarea,select{width:100%;min-height:44px;padding:.5rem .75rem;font:inherit;color:inherit;background:#fff;border:2px solid ${brand.ink};border-radius:6px}
textarea{min-height:7rem}
input[type=file]{display:block;width:100%;min-height:44px;padding:.5rem 0;font:inherit}
input[type=file]::file-selector-button{min-height:44px;margin-right:.75rem;padding:.5rem 1rem;font:inherit;font-weight:600;color:${brand.ink};background:#fff;border:2px solid ${brand.ink};border-radius:6px;cursor:pointer}
fieldset{border:0;margin:1rem 0;padding:0}
.opt{display:flex;align-items:center;gap:.6rem;min-height:44px;font-weight:400;margin:0}
.opt input{width:1.5rem;height:1.5rem;flex:none;accent-color:${brand.accent}}
.btn,button{display:inline-flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:.5rem 1.25rem;font:inherit;font-weight:700;color:${brand.onAccent};background:${brand.accent};border:2px solid ${brand.accent};border-radius:6px;text-decoration:none;cursor:pointer}
.err{border-left:4px solid ${brand.ink};background:#fff;padding:.5rem .75rem;margin:.5rem 0}
.err strong{display:block}
.note{font-size:.9rem}
.card{background:#fff;border:1px solid ${brand.ink};border-radius:8px;padding:1rem;margin:1rem 0}
.bar{position:fixed;left:0;right:0;bottom:0;display:flex;flex-wrap:wrap;gap:.5rem;padding:.75rem 1rem;background:${brand.bg};border-top:2px solid ${brand.ink}}
.bar .btn{flex:1 1 8rem;min-width:0}
.hp{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
img{max-width:100%;height:auto;display:block;border-radius:8px}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
`.replace(/\n/g, '');
}

export type ShellInput = {
  title: string;
  lang?: string;
  body: string;
  brand?: Brand;
  noindex?: boolean;
  description?: string;
};

export type Shell = { html: string; css: string; cssHash: string };

/** Full document. The stylesheet is inline and pinned by hash, so the CSP needs no 'unsafe-inline'. */
export function shell(input: ShellInput): Shell {
  const css = baseCss(input.brand ?? DEFAULT_BRAND);
  const cssHash = `sha256-${createHash('sha256').update(css).digest('base64')}`;
  const html =
    `<!doctype html><html lang="${esc(input.lang ?? 'en')}"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${esc(input.title)}</title>` +
    (input.description ? `<meta name="description" content="${esc(input.description)}">` : '') +
    (input.noindex ? `<meta name="robots" content="noindex, nofollow">` : '') +
    `<style>${css}</style></head><body>${input.body}</body></html>`;
  return { html, css, cssHash };
}

export type SurfaceHeaderKind = 'form' | 'page' | 'survey';

/** SPEC-5-07 section 5 headers for every public surface route. */
export function publicHeaders(
  kind: SurfaceHeaderKind,
  opts: { cssHash: string; imgOrigin?: string; cache?: string; frameAncestors?: string }
): Record<string, string> {
  const csp = [
    `default-src 'self'`,
    `style-src '${opts.cssHash}'`,
    `img-src 'self'${opts.imgOrigin ? ` ${opts.imgOrigin}` : ''}`,
    `script-src 'none'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
    `frame-src 'self'`,
    `frame-ancestors ${opts.frameAncestors ?? "'none'"}`
  ].join('; ');
  return {
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': kind === 'survey' ? 'no-referrer' : 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'Cache-Control': opts.cache ?? 'no-store',
    'Content-Type': 'text/html; charset=utf-8'
  };
}
