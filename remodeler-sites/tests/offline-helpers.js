// Pure helpers for the offline content checks. Each returns a list of problem strings (empty = clean).
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** @param {string} html @returns {string[]} */
function ids(html) {
  return [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
}

/**
 * Local link check for one built page. External https links are listed, never fetched.
 * Flags: empty hrefs, #anchors with no matching id, relative files that do not exist, javascript: links,
 * insecure http:// targets, and tel/mailto links with no value.
 * @param {string} html
 * @param {string} pageDir folder the page was written to (relative links resolve from here)
 * @returns {string[]}
 */
export function checkLinks(html, pageDir) {
  /** @type {string[]} */
  const problems = [];
  const known = new Set(ids(html));
  /** @type {Array<[string, string]>} */
  const refs = [];
  for (const m of html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g)) refs.push(['a[href]', m[1]]);
  for (const m of html.matchAll(/<link\b[^>]*?\bhref="([^"]*)"/g)) refs.push(['link[href]', m[1]]);
  for (const m of html.matchAll(/<(?:img|script|source|iframe)\b[^>]*?\bsrc="([^"]*)"/g)) refs.push(['src', m[1]]);
  for (const m of html.matchAll(/\bsrcset="([^"]*)"/g)) for (const part of m[1].split(',')) if (part.trim()) refs.push(['srcset', part.trim().split(/\s+/)[0]]);
  for (const m of html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) refs.push(['css url()', m[1]]);

  for (const [kind, raw] of refs) {
    const ref = raw.trim();
    if (ref === '') problems.push(`${kind}: empty reference`);
    else if (ref.startsWith('#')) {
      if (ref === '#') problems.push(`${kind}: bare "#" link`);
      else if (!known.has(decodeURIComponent(ref.slice(1)))) problems.push(`${kind}: anchor ${ref} has no element with that id`);
    } else if (/^javascript:/i.test(ref)) problems.push(`${kind}: javascript: link`);
    else if (/^tel:/i.test(ref)) { if (!/^tel:\+?\d{7,15}$/.test(ref)) problems.push(`${kind}: bad tel link "${ref}"`); }
    else if (/^mailto:/i.test(ref)) { if (!/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ref)) problems.push(`${kind}: bad mailto link "${ref}"`); }
    else if (/^http:\/\//i.test(ref)) problems.push(`${kind}: insecure http:// link "${ref}"`);
    else if (/^https:\/\//i.test(ref) || ref.startsWith('//') || ref.startsWith('data:')) continue;
    else {
      const file = decodeURIComponent(ref.split('#')[0].split('?')[0]);
      if (file && !existsSync(path.join(pageDir, file))) problems.push(`${kind}: local file "${file}" does not exist`);
    }
  }
  return problems;
}

/**
 * Image alt-text check. Every <img> needs an alt attribute with text.
 * An empty alt is accepted only when the image is marked decorative (role="presentation" or aria-hidden="true").
 * @param {string} html
 * @returns {string[]}
 */
export function checkAlt(html) {
  /** @type {string[]} */
  const problems = [];
  for (const m of html.matchAll(/<img\b[^>]*>/g)) {
    const tag = m[0];
    const src = (tag.match(/\bsrc="([^"]*)"/) || [])[1] || '(no src)';
    const alt = tag.match(/\balt="([^"]*)"/);
    const decorative = /\brole="presentation"/.test(tag) || /\baria-hidden="true"/.test(tag);
    if (!alt) problems.push(`img ${src}: no alt attribute`);
    else if (alt[1].trim() === '' && !decorative) problems.push(`img ${src}: empty alt on a non-decorative image`);
  }
  return problems;
}

/** @param {string} dir @returns {string[]} */
function filesIn(dir) {
  return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir).sort() : [];
}

/**
 * Asset license coverage. Every font and image a built site ships must be listed in ASSETS.md:
 *  - fonts/<file> by file name;
 *  - assets/ph-<kind>[-before][-flip].svg through a "placeholder:<kind>" row that also names ":before" / ":flip" when used;
 *  - any other file in assets/ (a real client image) by file name.
 * @param {string} pageDir built site folder
 * @param {string} assetsMd text of ASSETS.md
 * @returns {string[]}
 */
export function checkAssetsListed(pageDir, assetsMd) {
  /** @type {string[]} */
  const problems = [];
  for (const f of filesIn(path.join(pageDir, 'fonts'))) {
    if (!assetsMd.includes(f)) problems.push(`fonts/${f} is not listed in ASSETS.md`);
  }
  for (const f of filesIn(path.join(pageDir, 'assets'))) {
    const ph = f.match(/^ph-([a-z]+)((?:-before)?)((?:-flip)?)\.svg$/);
    if (!ph) {
      if (!assetsMd.includes(f)) problems.push(`assets/${f} is not listed in ASSETS.md (add its source and license)`);
      continue;
    }
    const row = assetsMd.split('\n').find((l) => l.includes(`placeholder:${ph[1]}`));
    if (!row) problems.push(`assets/${f}: no "placeholder:${ph[1]}" row in ASSETS.md`);
    else {
      if (ph[2] && !row.includes('`:before`')) problems.push(`assets/${f}: ASSETS.md row for ${ph[1]} does not mention :before`);
      if (ph[3] && !row.includes('`:flip`')) problems.push(`assets/${f}: ASSETS.md row for ${ph[1]} does not mention :flip`);
    }
  }
  return problems;
}

/**
 * Reverse check on the shipped font folder: every font file in src/fonts is listed in ASSETS.md and every font
 * file named in ASSETS.md exists.
 * @param {string} fontDir
 * @param {string} assetsMd
 * @returns {string[]}
 */
export function checkFontFolderMatchesAssets(fontDir, assetsMd) {
  /** @type {string[]} */
  const problems = [];
  const onDisk = filesIn(fontDir).filter((f) => f.endsWith('.woff2'));
  for (const f of onDisk) if (!assetsMd.includes(f)) problems.push(`src/fonts/${f} is not listed in ASSETS.md`);
  for (const m of assetsMd.matchAll(/[a-z0-9-]+\.woff2/g)) if (!onDisk.includes(m[0])) problems.push(`ASSETS.md names ${m[0]} but src/fonts does not have it`);
  return [...new Set(problems)];
}
