// Reads every *.json in a sites folder, validates all of them, then writes one folder per site.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { validateConfig, normalizeConfig, PHONE_PLACEHOLDER, URL_PLACEHOLDER } from './config.js';
import { renderPage, renderSitemap, renderRobots } from './render.js';

/**
 * Form endpoint comes from the environment and is OFF unless RR_FORM_ENABLED is exactly "1".
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
export function formEndpointFromEnv(env) {
  if (env.RR_FORM_ENABLED !== '1') return '';
  const url = (env.RR_FORM_ENDPOINT || '').trim();
  if (!url) return '';
  if (!/^https:\/\//.test(url) && !/^\/[^/]/.test(url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) {
    throw new Error('RR_FORM_ENDPOINT must be an https URL, a path starting with /, or a localhost URL');
  }
  return url;
}

/**
 * @typedef {Object} BuildResult
 * @property {boolean} ok
 * @property {string[]} errors
 * @property {string[]} warnings
 * @property {string[]} built
 */

/**
 * @param {{sitesDir: string, outDir: string, env?: Record<string, string | undefined>}} opts
 * @returns {BuildResult}
 */
export function buildAll({ sitesDir, outDir, env = {} }) {
  /** @type {BuildResult} */
  const result = { ok: false, errors: [], warnings: [], built: [] };
  let files;
  try {
    files = readdirSync(sitesDir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    result.errors.push(`cannot read sites folder: ${sitesDir}`);
    return result;
  }
  if (files.length === 0) {
    result.errors.push(`no .json site configs found in ${sitesDir}`);
    return result;
  }

  let formEndpoint = '';
  try {
    formEndpoint = formEndpointFromEnv(env);
  } catch (err) {
    result.errors.push(String(/** @type {Error} */ (err).message));
    return result;
  }

  /** @type {Array<{slug: string, config: import('./config.js').SiteConfig}>} */
  const sites = [];
  for (const file of files) {
    const slug = file.replace(/\.json$/, '');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
      result.errors.push(`${file}: file name must be lowercase letters, numbers and dashes`);
      continue;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(path.join(sitesDir, file), 'utf8'));
    } catch (err) {
      result.errors.push(`${file}: not valid JSON (${/** @type {Error} */ (err).message})`);
      continue;
    }
    const problems = validateConfig(raw);
    if (problems.length) {
      for (const p of problems) result.errors.push(`${file}: ${p}`);
      continue;
    }
    const config = normalizeConfig(raw);
    if (config.phone === PHONE_PLACEHOLDER) result.warnings.push(`${file}: phone is still ${PHONE_PLACEHOLDER}; the call button has no number to dial`);
    if (config.site_url === URL_PLACEHOLDER) result.warnings.push(`${file}: site_url is still ${URL_PLACEHOLDER}; no canonical link or sitemap address`);
    if (!config.example && config.noindex === false && (config.phone === PHONE_PLACEHOLDER || config.site_url === URL_PLACEHOLDER)) {
      result.errors.push(`${file}: a site that is not marked example and is indexable cannot have a placeholder phone or site_url`);
      continue;
    }
    sites.push({ slug, config });
  }

  // Build nothing if any config is bad, so a half-built dist is never mistaken for a good one.
  if (result.errors.length) return result;

  for (const { slug, config } of sites) {
    const dir = path.join(outDir, slug);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), renderPage(config, { formEndpoint }));
    writeFileSync(path.join(dir, 'sitemap.xml'), renderSitemap(config));
    writeFileSync(path.join(dir, 'robots.txt'), renderRobots(config));
    result.built.push(slug);
  }
  result.ok = true;
  return result;
}
