// Local preview server for dist/. Binds to 127.0.0.1 only.
// Usage: node src/preview.js [--port 4173] [--collect]
// With --collect it also accepts POST /__lead and appends the submission to data/leads.local.json.
// Nothing is ever sent anywhere else.
import http from 'node:http';
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveLead } from './lead-store.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const dataFile = path.join(root, 'data', 'leads.local.json');
const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const port = portIdx >= 0 ? Number(args[portIdx + 1]) : 4173;
const collect = args.includes('--collect');

const TYPES = /** @type {Record<string, string>} */ ({
  '.html': 'text/html; charset=utf-8',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
});

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (collect && req.method === 'POST' && url.pathname === '/__lead') {
    let body = '';
    req.on('data', (d) => {
      body += d;
      if (body.length > 20000) req.destroy();
    });
    req.on('end', () => {
      try {
        saveLead(dataFile, JSON.parse(body));
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end('bad request');
      }
    });
    return;
  }
  if (req.method !== 'GET') return void res.writeHead(405).end();

  if (url.pathname === '/') {
    const sites = existsSync(distDir) ? readdirSync(distDir).filter((d) => statSync(path.join(distDir, d)).isDirectory()) : [];
    const links = sites.map((s) => `<li><a href="/${s}/">${s}</a></li>`).join('');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return void res.end(`<!doctype html><title>Preview</title><h1>Built sites</h1><ul>${links || '<li>Nothing built yet. Run npm run build.</li>'}</ul>`);
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(distDir, rel));
  if (!file.startsWith(distDir + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    return void res.end('not found');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Preview: http://127.0.0.1:${port}/`);
  console.log(collect ? `Collecting form posts at /__lead into ${dataFile}` : 'Form collection is off (start with --collect to turn it on).');
});
