// Makes AVIF and WebP copies of the shop photos in several widths, plus the social share image and icons.
// Runs before every build (npm run build). Output: public/opt/ and lib/images.generated.json.
import sharp from "sharp";
import { mkdir, writeFile } from "node:fs/promises";

const SRC = {
  about1: "assets/About-1.jpg",
  about2: "assets/About-2.jpg",
  about4: "assets/About-4.jpg",
  precision: "assets/Precision-Auto-Body-Repair-with-Integrity.jpg",
  tacomaBefore: "assets/tacoma-before.jpg",
  tacomaAfter: "assets/tacoma-after.jpg",
};
const WIDTHS = [480, 800, 1200, 1600];
const out = "public/opt";
await mkdir(out, { recursive: true });

const manifest = {};
for (const [key, file] of Object.entries(SRC)) {
  const meta = await sharp(file).metadata();
  const widths = WIDTHS.filter((w) => w < meta.width).concat(meta.width > 1600 ? [] : [meta.width]);
  const ws = [...new Set(widths)].sort((a, b) => a - b);
  const entry = { width: meta.width, height: meta.height, avif: [], webp: [] };
  for (const w of ws) {
    const base = `${out}/${key}-${w}`;
    await sharp(file).resize({ width: w }).avif({ quality: 50 }).toFile(`${base}.avif`);
    await sharp(file).resize({ width: w }).webp({ quality: 74 }).toFile(`${base}.webp`);
    entry.avif.push([`/opt/${key}-${w}.avif`, w]);
    entry.webp.push([`/opt/${key}-${w}.webp`, w]);
  }
  manifest[key] = entry;
}

// Social share image (1200 x 630) and the logo in web sizes.
await sharp(SRC.tacomaAfter).resize(1200, 630, { fit: "cover", position: "centre" }).jpeg({ quality: 80 }).toFile(`${out}/og.jpg`);
await sharp("assets/logo.png").resize({ width: 372 }).webp({ quality: 85 }).toFile(`${out}/logo-372.webp`);
await sharp("assets/logo.png").resize({ width: 372 }).png({ compressionLevel: 9 }).toFile(`${out}/logo-372.png`);
await sharp("assets/logo.png").resize({ width: 600 }).png({ compressionLevel: 9 }).toFile(`${out}/logo-600.png`);
// Icons: the logo on a white square.
for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["apple-touch-icon.png", 180]]) {
  const inner = Math.round(size * 0.86);
  const logo = await sharp("assets/logo.png").resize({ width: inner, height: inner, fit: "inside" }).toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: "#ffffff" } }).composite([{ input: logo, gravity: "centre" }]).png().toFile(`public/${name}`);
}
await writeFile("lib/images.generated.json", JSON.stringify(manifest, null, 2) + "\n");
console.log("images:", Object.keys(manifest).length, "sets written");
