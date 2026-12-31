// npm run preview: serve dist/ locally. Also exports serveDir() for the Lighthouse and screenshot scripts.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json' };

/**
 * @param {string} dir
 * @param {number} port 0 picks a free port
 * @returns {Promise<{server: import('node:http').Server, port: number, close: () => Promise<void>}>}
 */
export function serveDir(dir, port = 0) {
  const root = path.resolve(dir);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      let file = path.join(root, decodeURIComponent(url.pathname));
      if (!file.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
      if ((await stat(file).catch(() => null))?.isDirectory()) file = path.join(file, 'index.html');
      const body = await readFile(file);
      const type = /** @type {Record<string, string>} */ (MIME)[path.extname(file)] || 'application/octet-stream';
      const gz = /gzip/.test(String(req.headers['accept-encoding'] || '')) && /^(text|application\/(xml|json))|svg/.test(type);
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...(gz ? { 'content-encoding': 'gzip', vary: 'accept-encoding' } : {}) });
      res.end(gz ? gzipSync(body) : body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const addr = /** @type {import('node:net').AddressInfo} */ (server.address());
      resolve({ server, port: addr.port, close: () => new Promise((r) => { server.close(() => r(undefined)); }) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { port } = await serveDir(path.join(root, 'dist'), Number(process.env.PORT) || 4173);
  console.log(`preview: http://127.0.0.1:${port}/  (run "npm run build" first; Ctrl+C to stop)`);
}
