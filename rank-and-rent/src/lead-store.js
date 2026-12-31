// Local-only lead storage for the dev preview. Writes one JSON file on this machine.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const FIELDS = ['name', 'phone', 'need', 'town', 'page'];

/**
 * Keep only the known text fields, trimmed and length-limited.
 * @param {unknown} input
 * @returns {Record<string, string>}
 */
export function cleanLead(input) {
  if (!input || typeof input !== 'object') throw new Error('lead must be an object');
  /** @type {Record<string, string>} */
  const out = {};
  for (const f of FIELDS) {
    const v = /** @type {Record<string, unknown>} */ (input)[f];
    out[f] = typeof v === 'string' ? v.trim().slice(0, 1000) : '';
  }
  if (!out.name || !out.phone || !out.need) throw new Error('name, phone and need are required');
  return out;
}

/**
 * @param {string} file
 * @param {unknown} lead
 */
export function saveLead(file, lead) {
  const clean = cleanLead(lead);
  mkdirSync(path.dirname(file), { recursive: true });
  /** @type {unknown[]} */
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  all.push({ received_at: new Date().toISOString(), ...clean });
  writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
}
