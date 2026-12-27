import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const samplesDir = path.join(root, 'clients', 'samples');
export const TEMPLATES = ['luxury', 'bold', 'warm', 'minimal', 'leadgen'];

/** @returns {string} */
export function tmp() {
  return mkdtempSync(path.join(tmpdir(), 'remodeler-'));
}

/** @param {string} name sample file name without .json @returns {Record<string, any>} */
export function sample(name) {
  return JSON.parse(readFileSync(path.join(samplesDir, `${name}.json`), 'utf8'));
}

export const SAMPLE_BY_TEMPLATE = {
  luxury: 'fernhollow-design-build',
  bold: 'steelgrid-builders',
  warm: 'hartwell-daughters-remodeling',
  minimal: 'marlow-haus-studio',
  leadgen: 'pinecrest-kitchen-bath-pros',
};

/**
 * Write client objects into a fresh clients dir and build it.
 * @param {Record<string, Record<string, any>>} clients slug -> config
 * @param {Record<string, string | undefined>} [env]
 */
export async function buildClients(clients, env = {}) {
  const { buildAll } = await import('../src/build.js');
  const dir = tmp();
  const clientsDir = path.join(dir, 'clients');
  mkdirSync(clientsDir, { recursive: true });
  for (const [slug, cfg] of Object.entries(clients)) writeFileSync(path.join(clientsDir, `${slug}.json`), JSON.stringify(cfg));
  const outDir = path.join(dir, 'dist');
  const result = buildAll({ clientsDir, outDir, env });
  return { result, outDir, dir, clientsDir };
}

/** @param {string} outDir @param {string} slug */
export function page(outDir, slug) {
  return readFileSync(path.join(outDir, slug, 'index.html'), 'utf8');
}

/** @param {string} html */
export function jsonLd(html) {
  const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!m) throw new Error('no JSON-LD found');
  return JSON.parse(m[1]);
}

export { cpSync };
