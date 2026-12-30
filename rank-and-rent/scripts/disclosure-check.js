// Local disclosure and claim checks for rank and rent pages. No network access, no writes.
//
// Usage:
//   node scripts/disclosure-check.js                       checks every sites/*.json
//   node scripts/disclosure-check.js --config a.json ...   checks these config files
//   node scripts/disclosure-check.js --html page.html ...  checks already-built HTML files
//   add --json for machine-readable output
// Exit code: 0 when every target passes, 1 when any fails, 2 on a usage or read error.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateConfig, normalizeConfig } from '../src/config.js';
import { renderPage, DISCLOSURE, FOOTER_DISCLOSURE } from '../src/render.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @typedef {Object} Finding
 * @property {string} rule
 * @property {string} reason
 * @property {string} [evidence]
 */

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&ndash;': '-' };

/** Visible text of a page: styles and scripts dropped, tags removed, entities decoded, spaces collapsed. */
export function visibleText(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(amp|lt|gt|quot|#39|ndash);/g, (m) => ENTITIES[m] || m)
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {unknown} v @param {string[]} out */
function allStrings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => allStrings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => allStrings(x, out));
  return out;
}

/** @type {Array<{rule: string, reason: string, re: RegExp, raw?: boolean}>} */
const CLAIM_RULES = [
  {
    rule: 'fake-reviews',
    reason: 'Page shows or implies reviews, testimonials or ratings. The template has none, so any such text is invented.',
    re: /\b(reviews?|testimonials?|rated|top[- ]rated|customers? (say|love|rave)|what (our )?(customers|clients) say|verified (customer|buyer)s?|stars?)\b|\b\d(\.\d)?\s*(\/\s*5|out of 5)\b|[\u2605\u2606]|aggregateRating|"@type":"(Review|Rating)"/i,
  },
  {
    rule: 'fake-gbp',
    raw: true,
    reason: 'Page claims or links a Google Business Profile, Google reviews or a Google map listing. No such profile exists for a referral page.',
    re: /google\s+(business|my business|maps?\s+(listing|profile)|reviews?|rating)|\bGBP\b|verified on google|find us on google|"@type":"LocalBusiness"|maps\.google|google\.com\/maps|g\.page|<iframe/i,
  },
  {
    rule: 'licensed-claim',
    reason: 'Page says or implies a license ("licensed", "license"). A referral page is not a contractor and may not claim one.',
    re: /\blicen[sc](ed|e|ing)\b/i,
  },
  {
    rule: 'forbidden-name',
    reason: 'Page uses the name "Laredo Concrete Contractors", which was flagged as not allowed.',
    re: /laredo\s+concrete\s+contractors/i,
  },
];

const RECORDING_MENTION =
  /\b(calls?\b[^.<]{0,80}\b(recorded|recording|monitored)|(recorded|monitored)\s+(for|calls?|line)|call\s+recording|recording\s+(of\s+)?(calls?|your))/i;

/**
 * Checks a page that is already rendered HTML. Pure string work.
 * @param {string} html
 * @param {string[]} [extraStrings] more text to scan for claims (for example raw config values)
 * @returns {Finding[]}
 */
export function checkHtml(html, extraStrings = []) {
  /** @type {Finding[]} */
  const findings = [];
  const text = visibleText(html);
  const scan = [text, html.match(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/i)?.[1] || '', ...extraStrings];
  const metaDesc = html.match(/<meta name="description" content="([^"]*)"/i)?.[1];
  if (metaDesc) scan.push(metaDesc);
  const hay = scan.join('\n');

  const norm = text.toLowerCase();
  if (!norm.includes(DISCLOSURE.toLowerCase())) {
    findings.push({
      rule: 'missing-referral-disclosure',
      reason: `Top-of-page referral disclosure is missing. Expected: "${DISCLOSURE}"`,
    });
  }
  if (!norm.includes(FOOTER_DISCLOSURE.toLowerCase())) {
    findings.push({
      rule: 'missing-referral-disclosure',
      reason: 'Footer referral disclosure is missing (the "This website is a referral service..." paragraph).',
    });
  }

  for (const { rule, reason, re, raw } of CLAIM_RULES) {
    // The template's own disclosure says "not the contractor"; remove it so it cannot match by accident.
    const cleaned = (raw ? hay + '\n' + html : hay).split(DISCLOSURE).join(' ').split(FOOTER_DISCLOSURE).join(' ');
    const m = cleaned.match(re);
    if (m) findings.push({ rule, reason, evidence: m[0].trim() });
  }

  // Call recording: any mention requires a recording notice that is visible before the first tel: link.
  const rec = text.match(RECORDING_MENTION);
  if (rec) {
    const el = /<(\w+)\b[^>]*(?:id="recording-notice"|data-recording-notice)[^>]*>([\s\S]*?)<\/\1>/i.exec(html);
    const noticeAt = el ? el.index : -1;
    const firstCall = html.search(/href="tel:/i);
    const hasNotice = !!el && /record/i.test(visibleText(el[2]));
    if (!hasNotice) {
      findings.push({
        rule: 'recording-notice-missing',
        reason: 'Page mentions call recording or monitoring but has no recording notice (an element with id="recording-notice" or data-recording-notice that mentions recording).',
        evidence: rec[0].trim(),
      });
    } else if (firstCall >= 0 && noticeAt > firstCall) {
      findings.push({
        rule: 'recording-notice-after-call-button',
        reason: 'Recording notice appears after the first call button. It must come before the visitor can tap to call.',
        evidence: rec[0].trim(),
      });
    }
  }
  return findings;
}

/**
 * Checks a raw (parsed) site config: validates it, renders it with the template, then checks the page.
 * @param {unknown} raw
 * @returns {{findings: Finding[], rendered: boolean}}
 */
export function checkConfig(raw) {
  /** @type {Finding[]} */
  const findings = [];
  const problems = validateConfig(raw);
  for (const p of problems) findings.push({ rule: 'build-validation', reason: `The build would reject this config: ${p}` });
  let html = '';
  let rendered = false;
  try {
    html = renderPage(normalizeConfig(/** @type {any} */ (raw)));
    rendered = true;
  } catch (err) {
    findings.push({ rule: 'config-unrenderable', reason: `Config cannot be rendered: ${/** @type {Error} */ (err).message}` });
  }
  const rawStrings = allStrings(raw);
  if (rendered) {
    findings.push(...checkHtml(html, rawStrings));
  } else {
    // Still scan the raw text so claim problems are reported.
    findings.push(...checkHtml('', rawStrings).filter((f) => f.rule !== 'missing-referral-disclosure'));
  }
  return { findings: dedupe(findings), rendered };
}

/** @param {Finding[]} list */
function dedupe(list) {
  const seen = new Set();
  return list.filter((f) => {
    const k = `${f.rule}|${f.reason}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  /** @type {Array<{label: string, kind: 'config'|'html'}>} */
  const targets = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--config' || args[i] === '--html') {
      const kind = args[i] === '--config' ? 'config' : 'html';
      while (args[i + 1] && !args[i + 1].startsWith('--')) targets.push({ label: args[++i], kind });
    } else if (args[i] === '--sites' && args[i + 1]) {
      const dir = path.resolve(args[++i]);
      for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) targets.push({ label: path.join(dir, f), kind: 'config' });
    }
  }
  if (targets.length === 0) {
    const dir = path.join(root, 'sites');
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) targets.push({ label: path.join(dir, f), kind: 'config' });
  }
  const results = [];
  for (const t of targets) {
    let findings;
    try {
      const body = readFileSync(t.label, 'utf8');
      findings = t.kind === 'html' ? checkHtml(body) : checkConfig(JSON.parse(body)).findings;
    } catch (err) {
      console.error(`cannot check ${t.label}: ${/** @type {Error} */ (err).message}`);
      process.exit(2);
    }
    results.push({ target: path.relative(process.cwd(), t.label), pass: findings.length === 0, findings });
  }
  if (json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const r of results) {
      console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.target}`);
      for (const f of r.findings) console.log(`      [${f.rule}] ${f.reason}${f.evidence ? ` (found: "${f.evidence}")` : ''}`);
    }
    const failed = results.filter((r) => !r.pass).length;
    console.log(`${results.length - failed} passed, ${failed} failed`);
  }
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
