// Assembles one full HTML page: head, inlined CSS, template body, small inline script, JSON-LD.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TEMPLATE_META } from '../templates/meta.js';
import { TEMPLATES } from '../templates/index.js';
import { headTags, jsonLdScript } from './seo.js';
import { ensureContrast, mix } from './color.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE_CSS = readFileSync(path.join(here, 'base.css'), 'utf8');
const SITE_JS = readFileSync(path.join(here, 'site.js'), 'utf8');

/** @param {string} css */
export function minifyCss(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{}:;,>~])\s*/g, '$1').replace(/;}/g, '}').trim();
}

/** @param {string} family */
const q = (family) => `"${family}"`;

/**
 * @param {import('../config.js').SiteConfig & {logo?: any}} cfg
 * @param {{formEndpoint?: string}} [opts]
 * @returns {{html: string, fonts: string[]}} fonts = file names the build must copy to fonts/
 */
export function renderPage(cfg, opts = {}) {
  const meta = TEMPLATE_META[cfg.template];
  const tpl = TEMPLATES[cfg.template];
  const fontFaces = meta.fonts.map((f) => `@font-face{font-family:${q(f.family)};src:url(fonts/${f.file}) format("woff2");font-weight:${f.weight};font-style:${f.style || 'normal'};font-display:swap}`).join('');
  const c = cfg.colors;
  // The link/focus colour must stay readable on the page background even when a client colour is pale.
  const focus = ensureContrast(c.primary, c.background, 3);
  // Text-safe versions of the brand colours: primary/accent used as TEXT must stay readable on the page background and
  // on the soft tinted section backgrounds the templates use, whatever colours a client supplies.
  const tints = [c.background, mix(c.background, '#000000', 0.12), mix(c.background, c.primary, 0.3), mix(c.background, c.accent, 0.3)];
  const safe = (/** @type {string} */ fg) => tints.reduce((acc, bg) => ensureContrast(acc, bg, 4.6), fg);
  const vars = `:root{--primary-text:${safe(c.primary)};--accent-text:${safe(c.accent)};--primary:${c.primary};--accent:${c.accent};--bg:${c.background};--text:${c.text};--dark:${c.dark};--on-primary:${cfg.derived.onPrimary};--on-accent:${cfg.derived.onAccent};--on-dark:${cfg.derived.onDark};--focus:${focus}}`;
  const css = minifyCss(fontFaces + vars + BASE_CSS + tpl.css);
  const preload = meta.fonts.filter((f) => f.preload).map((f) => `fonts/${f.file}`);
  const body = tpl.render(cfg, { formEndpoint: opts.formEndpoint || '' });
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
${headTags(/** @type {any} */ (cfg), { preloadFonts: preload })}
<style>${css}</style>
${jsonLdScript(cfg)}
</head>
<body id="top" class="t-${cfg.template}">
<a class="skip" href="#main">Skip to main content</a>
${body}
<script>${SITE_JS.trim()}</script>
</body>
</html>
`;
  return { html, fonts: meta.fonts.map((f) => f.file) };
}
