// dist/index.html: all templates side by side as live cards. Uses system fonts and makes no external requests.
import { esc } from './shared/escape.js';

/**
 * @param {Array<{slug: string, template: string, isSample: boolean, name: string}>} built
 * @param {Record<string, import('./templates/meta.js').TemplateMeta>} meta
 */
export function renderPreviewIndex(built, meta) {
  const cards = Object.values(meta).map((m) => {
    const site = built.find((b) => b.template === m.name && b.isSample);
    const href = site ? `${site.slug}/` : '';
    const frames = site ? `<div class="frames"><div class="frame desk" data-w="1440"><iframe src="${esc(href)}" title="${esc(m.label)} sample, desktop" loading="lazy" width="1440" height="900" tabindex="-1"></iframe></div><div class="frame mob" data-w="390"><iframe src="${esc(href)}" title="${esc(m.label)} sample, phone" loading="lazy" width="390" height="780" tabindex="-1"></iframe></div></div>` : '<p>No sample site for this template.</p>';
    return `<article class="card"><header><p class="k">${esc(m.name)}</p><h2>${esc(m.label)}</h2><p>${esc(m.description)}</p><p class="suit"><strong>Suits:</strong> ${esc(m.suits)}</p></header>${frames}${site ? `<p class="open"><a href="${esc(href)}">Open ${esc(m.label)} sample (${esc(site.name)})</a></p>` : ''}</article>`;
  }).join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Kynetic Remodel site templates: preview</title><meta name="description" content="Preview of the five remodeler website templates. Sample sites only.">
<link rel="icon" href="data:,">
<style>
*{box-sizing:border-box}body{margin:0;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f4f1ec;color:#1b1713}
.wrap{width:min(100% - 2rem,84rem);margin:auto}h1{font-size:clamp(1.8rem,4vw,2.8rem);line-height:1.1;margin:0 0 .6rem}
.top{padding:3rem 0 1.5rem}.top p{max-width:46rem;margin:0}.note{margin-top:1rem!important;font-size:.9rem;color:#4a423a}
.grid{display:grid;gap:1.5rem;padding-bottom:4rem}@media(min-width:1000px){.grid{grid-template-columns:1fr 1fr}}
.card{background:#fff;border:1px solid #ddd5c9;border-radius:14px;padding:1.4rem}.card h2{margin:.1rem 0 .4rem;font-size:1.4rem}.card p{margin:.3rem 0}
.k{font:600 .75rem/1 ui-monospace,monospace;letter-spacing:.14em;text-transform:uppercase;color:#a04a1c}.suit{font-size:.92rem;color:#3d352d}
.frames{display:grid;grid-template-columns:3fr 1fr;gap:.8rem;margin:1rem 0;align-items:start}
.frame{position:relative;overflow:hidden;border:1px solid #cfc6b8;border-radius:8px;background:#eee}.frame iframe{border:0;transform-origin:0 0;position:absolute;left:0;top:0;pointer-events:none;background:#fff}
.open a{display:inline-block;background:#1b1713;color:#fff;padding:.75rem 1.1rem;border-radius:999px;text-decoration:none;font-weight:600;min-height:44px}
.open a:focus-visible{outline:3px solid #a04a1c;outline-offset:3px}
</style></head><body>
<div class="wrap"><header class="top"><h1>Kynetic Remodel: five website templates</h1><p>Pick a style. Every template reads the same client config file, so changing the <code>template</code> field re-skins the same content. All five below are fictional sample remodelers with placeholder artwork.</p><p class="note">Preview only. Not indexed. Forms on sample sites send nothing.</p></header>
<main class="grid">${cards}</main></div>
<script>document.querySelectorAll('.frame').forEach(function(f){var i=f.querySelector('iframe'),w=+f.dataset.w,h=+i.getAttribute('height');function s(){var k=f.clientWidth/w;i.style.transform='scale('+k+')';f.style.height=h*k+'px'}s();addEventListener('resize',s)})</script>
</body></html>
`;
}
