// Reads every client JSON (clients/*.json and clients/samples/*.json), validates ALL of them, then writes
// dist/<client>/ (index.html, sitemap.xml, robots.txt, fonts/, assets/) plus the preview index dist/index.html.
import { readdirSync, mkdirSync, writeFileSync, copyFileSync, rmSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig, normalizeConfig, readClientFile } from './config.js';
import { createAssetStore, resolveImages } from './shared/images.js';
import { renderPage } from './shared/page.js';
import { renderSitemap, renderRobots } from './shared/seo.js';
import { renderPreviewIndex } from './preview-index.js';
import { TEMPLATE_META } from './templates/meta.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FONT_DIR = path.join(here, 'fonts');

/**
 * Form endpoint comes from the environment and is OFF unless REMODELER_FORM_ENABLED is exactly "1".
 * It is only used for clients whose flags.form_enabled is true. Never point it at a live webhook in a PR.
 * @param {Record<string, string | undefined>} env
 */
export function formEndpointFromEnv(env) {
  if (env.REMODELER_FORM_ENABLED !== '1') return '';
  const url = (env.REMODELER_FORM_ENDPOINT || '').trim();
  if (!url) return '';
  if (!/^https:\/\//.test(url) && !/^\/[^/]/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
    throw new Error('REMODELER_FORM_ENDPOINT must be an https URL, a path starting with /, or a localhost URL');
  }
  return url;
}

/**
 * @typedef {Object} BuildResult
 * @property {boolean} ok
 * @property {string[]} errors
 * @property {string[]} warnings
 * @property {Array<{slug: string, template: string, isSample: boolean, name: string}>} built
 */

/** @param {string} dir @returns {string[]} json files directly in dir */
function jsonIn(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
}

/**
 * @param {{clientsDir: string, outDir: string, env?: Record<string, string | undefined>, includeSamples?: boolean}} opts
 * @returns {BuildResult}
 */
export function buildAll({ clientsDir, outDir, env = {}, includeSamples = true }) {
  /** @type {BuildResult} */
  const result = { ok: false, errors: [], warnings: [], built: [] };
  const files = [...jsonIn(clientsDir), ...(includeSamples ? jsonIn(path.join(clientsDir, 'samples')) : [])];
  if (files.length === 0) {
    result.errors.push(`no client .json files found in ${clientsDir}`);
    return result;
  }
  let endpoint = '';
  try {
    endpoint = formEndpointFromEnv(env);
  } catch (e) {
    result.errors.push(String(/** @type {Error} */ (e).message));
    return result;
  }

  /** @type {Array<{slug: string, file: string, cfg: import('./config.js').SiteConfig}>} */
  const clients = [];
  const seen = new Set();
  for (const file of files) {
    const slug = path.basename(file, '.json');
    const label = path.relative(clientsDir, file);
    if (seen.has(slug)) { result.errors.push(`${label}: duplicate client file name "${slug}" (names must be unique across clients/ and clients/samples/)`); continue; }
    seen.add(slug);
    let raw;
    try {
      raw = readClientFile(file);
    } catch (e) {
      result.errors.push(String(/** @type {Error} */ (e).message));
      continue;
    }
    const v = validateConfig(raw, label);
    result.errors.push(...v.errors);
    result.warnings.push(...v.warnings);
    if (v.errors.length === 0) clients.push({ slug, file, cfg: normalizeConfig(raw) });
  }
  if (result.errors.length) return result;

  // Render everything in memory first so a failure leaves dist untouched.
  /** @type {Array<{slug: string, html: string, fonts: string[], store: ReturnType<typeof createAssetStore>, cfg: any}>} */
  const rendered = [];
  for (const c of clients) {
    try {
      const store = createAssetStore();
      const cfg = resolveImages(c.cfg, { baseDir: path.dirname(c.file), store });
      const { html, fonts } = renderPage(cfg, { formEndpoint: endpoint });
      rendered.push({ slug: c.slug, html, fonts, store, cfg });
    } catch (e) {
      result.errors.push(`${c.slug}: ${/** @type {Error} */ (e).message}`);
    }
  }
  if (result.errors.length) return result;

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  for (const r of rendered) {
    const dir = path.join(outDir, r.slug);
    mkdirSync(path.join(dir, 'fonts'), { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), r.html);
    writeFileSync(path.join(dir, 'sitemap.xml'), renderSitemap(r.cfg));
    writeFileSync(path.join(dir, 'robots.txt'), renderRobots(r.cfg));
    for (const f of new Set(r.fonts)) copyFileSync(path.join(FONT_DIR, f), path.join(dir, 'fonts', f));
    for (const [rel, content] of r.store.files) {
      const target = path.join(dir, rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    result.built.push({ slug: r.slug, template: r.cfg.template, isSample: r.cfg.flags.is_sample, name: r.cfg.business.name });
  }
  writeFileSync(path.join(outDir, 'index.html'), renderPreviewIndex(result.built, TEMPLATE_META));
  result.ok = true;
  return result;
}
