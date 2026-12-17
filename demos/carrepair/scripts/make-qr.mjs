// Makes print QR codes that open the estimate page. Run: npm run qr -- <out dir>
// The ?utm tags let analytics count scans separately from other visits.
import QRCode from "qrcode";
import sharp from "sharp";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] || "qr";
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://aaautobodytx.com").replace(/\/$/, "");
mkdirSync(out, { recursive: true });

const codes = [
  { file: "estimate-en", url: `${SITE}/estimate/?utm_source=qr&utm_medium=print&utm_campaign=shop`, label: "Scan for a free estimate", sub: "AA Auto Body Shop · (214) 541-2788" },
  { file: "estimate-es", url: `${SITE}/es/cotizacion/?utm_source=qr&utm_medium=print&utm_campaign=shop`, label: "Escanee para una cotización gratis", sub: "AA Auto Body Shop · (214) 541-2788" },
];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
for (const c of codes) {
  const opts = { errorCorrectionLevel: "H", margin: 2, color: { dark: "#000000", light: "#ffffff" } };
  writeFileSync(join(out, `${c.file}.svg`), await QRCode.toString(c.url, { ...opts, type: "svg" }));
  await QRCode.toFile(join(out, `${c.file}.png`), c.url, { ...opts, width: 2048 });

  // Labeled card, 1200 x 1500, for a counter sign or flyer.
  const qrSvg = (await QRCode.toString(c.url, { ...opts, type: "svg", margin: 0 })).replace("<svg ", '<svg x="150" y="150" width="900" height="900" ');
  const card = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500" viewBox="0 0 1200 1500">
  <rect width="1200" height="1500" fill="#ffffff"/>
  <rect x="0" y="1150" width="1200" height="350" fill="#f5c518"/>
  ${qrSvg}
  <text x="600" y="1270" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="64" font-weight="700" fill="#000">${esc(c.label)}</text>
  <text x="600" y="1360" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="42" fill="#000">${esc(c.sub)}</text>
</svg>`;
  writeFileSync(join(out, `${c.file}-card.svg`), card);
  await sharp(Buffer.from(card)).png().toFile(join(out, `${c.file}-card.png`));
  console.log(`${c.file}: ${c.url}`);
}
