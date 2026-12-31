// Image helpers: resolve config image values into {src, alt, width, height} objects and collect asset files.
// Local files are copied into the site's assets folder. Remote image URLs are rejected so a built page never
// makes an external request. "placeholder:<kind>[:before][:flip]" generates an original SVG (see art.js).
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { renderScene, SCENE_KINDS } from './art.js';
import { TEMPLATE_META } from '../templates/meta.js';

/**
 * @typedef {{src: string, alt: string, width: number, height: number, webp?: string, avif?: string}} Img
 */

/** @returns {{files: Map<string, Buffer | string>}} */
export function createAssetStore() {
  return { files: new Map() };
}

/**
 * Read pixel size from a PNG, JPEG, GIF, WebP or SVG buffer.
 * @param {Buffer} buf
 * @param {string} ext
 * @returns {{width: number, height: number} | null}
 */
export function sniffSize(buf, ext) {
  try {
    if (ext === '.png' && buf.length > 24) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (ext === '.gif') return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    if (ext === '.jpg' || ext === '.jpeg') {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        i += 2 + len;
      }
    }
    if (ext === '.webp') {
      const kind = buf.toString('ascii', 12, 16);
      if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }; }
      if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    }
    if (ext === '.svg') {
      const t = buf.toString('utf8', 0, 2000);
      const vb = t.match(/viewBox="[\d.\-]+[ ,]+[\d.\-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/);
      if (vb) return { width: Math.round(Number(vb[1])), height: Math.round(Number(vb[2])) };
      const w = t.match(/\bwidth="([\d.]+)"/);
      const h = t.match(/\bheight="([\d.]+)"/);
      if (w && h) return { width: Math.round(Number(w[1])), height: Math.round(Number(h[1])) };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * @param {any} input string or image object
 * @param {{baseDir: string, store: ReturnType<typeof createAssetStore>, colors: any, tone: 'dark'|'light'|'warm', fallbackAlt: string, where: string}} ctx
 * @returns {Img}
 */
export function resolveImage(input, ctx) {
  const obj = typeof input === 'string' ? { src: input } : { ...input };
  const alt = typeof obj.alt === 'string' ? obj.alt : ctx.fallbackAlt;
  const src = String(obj.src);
  if (src.startsWith('placeholder:')) {
    const [, kind, ...mods] = src.split(':');
    if (!SCENE_KINDS.includes(kind)) throw new Error(`${ctx.where}: unknown placeholder "${src}" (kinds: ${SCENE_KINDS.join(', ')})`);
    const before = mods.includes('before');
    const flip = mods.includes('flip');
    const name = `ph-${kind}${before ? '-before' : ''}${flip ? '-flip' : ''}.svg`;
    const { svg, width, height } = renderScene(kind, ctx.colors, { tone: ctx.tone, before, flip, title: alt });
    ctx.store.files.set(`assets/${name}`, svg);
    return { src: `assets/${name}`, alt, width, height };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) throw new Error(`${ctx.where}: image "${src}" is a remote URL. Put the file next to the client JSON and use its path (built pages make no external requests).`);
  if (path.isAbsolute(src)) throw new Error(`${ctx.where}: image path "${src}" must be relative to the client file`);
  const copyIn = (/** @type {string} */ rel) => {
    const abs = path.resolve(ctx.baseDir, rel);
    if (!existsSync(abs)) throw new Error(`${ctx.where}: image file not found: ${rel} (looked in ${ctx.baseDir})`);
    const buf = readFileSync(abs);
    const name = path.basename(rel);
    ctx.store.files.set(`assets/${name}`, buf);
    return { buf, name, ext: path.extname(name).toLowerCase() };
  };
  const main = copyIn(src);
  let width = Number(obj.width);
  let height = Number(obj.height);
  if (!(width > 0 && height > 0)) {
    const size = sniffSize(main.buf, main.ext);
    if (!size) throw new Error(`${ctx.where}: cannot read the size of ${src}; add "width" and "height" to the image object`);
    ({ width, height } = size);
  }
  /** @type {Img} */
  const out = { src: `assets/${main.name}`, alt, width, height };
  if (obj.webp) out.webp = `assets/${copyIn(obj.webp).name}`;
  if (obj.avif) out.avif = `assets/${copyIn(obj.avif).name}`;
  return out;
}

/**
 * Return a copy of the config with every image value resolved and its file queued in the store.
 * @param {import('../config.js').SiteConfig} cfg
 * @param {{baseDir: string, store: ReturnType<typeof createAssetStore>}} opts
 * @returns {import('../config.js').SiteConfig & {logo: {kind: 'text'} | {kind: 'svg', svg: string} | {kind: 'img', img: Img}}}
 */
export function resolveImages(cfg, { baseDir, store }) {
  const next = /** @type {any} */ (structuredClone(cfg));
  const base = { baseDir, store, colors: cfg.colors, tone: TEMPLATE_META[cfg.template].art };
  const name = cfg.business.name;
  /** @param {any} v @param {string} where @param {string} alt */
  const one = (v, where, alt) => resolveImage(v, { ...base, where, fallbackAlt: alt });

  if (next.hero.image) next.hero.image = one(next.hero.image, 'hero.image', `${name} remodeling project in ${cfg.city}, ${cfg.state}`);
  if (next.business.owner_photo) next.business.owner_photo = one(next.business.owner_photo, 'business.owner_photo', next.business.owner_name ? `Portrait of ${next.business.owner_name}` : `Portrait of the owner of ${name}`);
  next.services.forEach((/** @type {any} */ s, /** @type {number} */ i) => { if (s.image) s.image = one(s.image, `services[${i}].image`, `${s.name} by ${name}`); });
  next.projects.forEach((/** @type {any} */ p, /** @type {number} */ i) => {
    p.image = one(p.image, `projects[${i}].image`, p.title);
    if (p.before_image) p.before_image = one(p.before_image, `projects[${i}].before_image`, `${p.title}, before`);
    if (p.after_image) p.after_image = one(p.after_image, `projects[${i}].after_image`, `${p.title}, after`);
  });
  next.before_after.forEach((/** @type {any} */ b, /** @type {number} */ i) => {
    b.before = one(b.before, `before_after[${i}].before`, `${b.caption || 'Project'}, before`);
    b.after = one(b.after, `before_after[${i}].after`, `${b.caption || 'Project'}, after`);
  });
  if (next.seo.og_image) next.seo.og_image = one(next.seo.og_image, 'seo.og_image', name);

  const logo = cfg.business.logo;
  if (typeof logo === 'string' && logo.trim().startsWith('<svg')) {
    const svg = logo.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/\son\w+="[^"]*"/gi, '');
    next.logo = { kind: 'svg', svg };
  } else if (typeof logo === 'string' && logo.trim()) {
    next.logo = { kind: 'img', img: one(logo, 'business.logo', `${name} logo`) };
  } else next.logo = { kind: 'text' };
  return next;
}
