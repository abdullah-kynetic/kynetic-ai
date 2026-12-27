// Original, generated SVG placeholder "photos" for sample sites. No third-party imagery is used.
// Every scene is drawn here from flat shapes and takes its colours from the site config,
// so placeholders always match the client's palette. Real clients replace them with their own photos.
import { mix } from './color.js';

export const SCENE_KINDS = ['kitchen', 'bath', 'living', 'exterior', 'deck', 'basement', 'portrait'];

/**
 * @typedef {Object} ArtColors
 * @property {string} primary
 * @property {string} accent
 * @property {string} background
 * @property {string} text
 * @property {string} dark
 */

/** @param {number} x @param {number} y @param {number} w @param {number} h @param {string} fill @param {number} [rx] @param {number} [op] */
const r = (x, y, w, h, fill, rx = 0, op = 1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"${rx ? ` rx="${rx}"` : ''}${op < 1 ? ` opacity="${op}"` : ''}/>`;
/** @param {number} cx @param {number} cy @param {number} rad @param {string} fill @param {number} [op] */
const c = (cx, cy, rad, fill, op = 1) => `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}"${op < 1 ? ` opacity="${op}"` : ''}/>`;
/** @param {string} pts @param {string} fill @param {number} [op] */
const poly = (pts, fill, op = 1) => `<polygon points="${pts}" fill="${fill}"${op < 1 ? ` opacity="${op}"` : ''}/>`;

/**
 * @param {ArtColors} col
 * @param {'dark'|'light'|'warm'} tone
 * @param {boolean} before
 */
function palette(col, tone, before) {
  const { primary, accent, background, text, dark } = col;
  let p;
  if (tone === 'dark') {
    p = {
      wall: mix(dark, primary, 0.45), wall2: mix(dark, primary, 0.25), floor: mix(dark, '#000000', 0.25),
      furn: mix(dark, '#ffffff', 0.18), furn2: mix(dark, accent, 0.35), top: mix(background, dark, 0.35),
      accent, glass: mix(dark, '#9fb4c4', 0.4), light: mix(accent, '#ffffff', 0.55), sky: mix(dark, '#8aa0b0', 0.35), green: mix(dark, '#6c8a5a', 0.5),
    };
  } else if (tone === 'warm') {
    p = {
      wall: mix(background, primary, 0.14), wall2: mix(background, primary, 0.28), floor: mix(primary, dark, 0.45),
      furn: mix(background, primary, 0.55), furn2: mix(primary, dark, 0.2), top: mix(background, '#ffffff', 0.6),
      accent, glass: mix('#cfe3ee', background, 0.3), light: mix(accent, '#ffffff', 0.5), sky: mix('#cfe3ee', background, 0.2), green: mix('#7f9a63', background, 0.2),
    };
  } else {
    p = {
      wall: mix(background, '#ffffff', 0.55), wall2: mix(background, text, 0.1), floor: mix(background, text, 0.28),
      furn: mix(background, text, 0.55), furn2: mix(text, background, 0.15), top: '#ffffff',
      accent, glass: mix('#d4e4ee', '#ffffff', 0.4), light: '#ffffff', sky: mix('#d4e4ee', '#ffffff', 0.5), green: mix('#8da57a', background, 0.3),
    };
  }
  if (before) {
    const grey = '#8a8782';
    for (const k of /** @type {Array<keyof typeof p>} */ (Object.keys(p))) p[k] = mix(p[k], grey, 0.62);
    p.accent = mix(accent, grey, 0.75);
  }
  return p;
}

/** @param {ReturnType<typeof palette>} p */
function wallAndFloor(p, horizon = 700) {
  return r(0, 0, 1600, horizon, p.wall) + r(0, horizon, 1600, 1000 - horizon, p.floor) +
    Array.from({ length: 9 }, (_, i) => r(0, horizon + 30 + i * 36, 1600, 2, '#000000', 0, 0.12)).join('');
}

/** @param {ReturnType<typeof palette>} p */
function studs(p) {
  return Array.from({ length: 14 }, (_, i) => r(60 + i * 105, 0, 22, 700, mix(p.wall, '#c9a46a', 0.35), 0, 0.9)).join('') +
    poly('0,0 1600,0 1600,60 0,110', p.wall2, 0.9) + r(300, 640, 520, 70, '#d9d4c8', 0, 0.8) + r(900, 600, 260, 100, '#b8ad98', 0, 0.9);
}

/** @type {Record<string, (p: ReturnType<typeof palette>, before: boolean) => string>} */
const SCENES = {
  kitchen: (p, before) => wallAndFloor(p, 690) +
    r(1080, 110, 360, 330, p.glass) + r(1080, 110, 360, 12, p.furn) + r(1080, 270, 360, 8, p.furn) + r(1255, 110, 10, 330, p.furn) +
    poly('1080,440 1440,440 1560,720 1000,720', p.light, 0.12) +
    (before ? studs(p) : (
      Array.from({ length: 5 }, (_, i) => r(60 + i * 190, 90, 175, 270, p.furn2, 4) + r(60 + i * 190 + 150, 210, 5, 60, p.accent)).join('') +
      r(40, 430, 960, 130, p.wall2) + Array.from({ length: 16 }, (_, i) => r(40 + i * 60, 430, 2, 130, '#000000', 0, 0.12)).join('') +
      [330, 640, 950].map((x) => r(x - 1, 0, 3, 130, p.furn) + `<path d="M${x - 55} 190 a55 55 0 0 1 110 0z" fill="${p.accent}"/>` + poly(`${x - 50},190 ${x + 50},190 ${x + 120},300 ${x - 120},300`, p.light, 0.12)).join(''))) +
    r(40, 560, 1000, 22, p.top) + r(40, 582, 1000, 190, before ? p.wall2 : p.furn, 3) +
    Array.from({ length: 5 }, (_, i) => r(55 + i * 195, 598, 175, 160, '#000000', 4, 0.1) + (before ? '' : r(55 + i * 195 + 70, 600, 40, 5, p.accent))).join('') +
    r(280, 740, 1100, 40, p.top, 4) + r(300, 780, 1060, 190, before ? p.wall2 : p.furn2, 3) + r(300, 780, 1060, 8, '#000000', 0, 0.15) +
    (before ? '' : [450, 800, 1150].map((x) => r(x - 6, 800, 12, 110, p.furn) + `<ellipse cx="${x}" cy="840" rx="46" ry="14" fill="${p.accent}"/>`).join('')),
  bath: (p, before) => r(0, 0, 1600, 1000, p.wall) +
    (before ? studs(p) : Array.from({ length: 22 }, (_, i) => r(i * 76, 0, 2, 720, '#000000', 0, 0.1)).join('') + Array.from({ length: 10 }, (_, i) => r(0, i * 76, 1600, 2, '#000000', 0, 0.1)).join('')) +
    r(0, 720, 1600, 280, p.floor) + Array.from({ length: 12 }, (_, i) => r(i * 140, 720, 2, 280, '#000000', 0, 0.12)).join('') +
    (before ? r(900, 330, 520, 380, '#a9a49a', 0, 0.9) : r(430, 120, 420, 340, p.accent, 8, 0.0) + r(440, 130, 400, 320, p.glass, 6) + r(430, 120, 420, 14, p.furn) + r(430, 446, 420, 14, p.furn) + r(430, 120, 14, 340, p.furn) + r(836, 120, 14, 340, p.furn) + poly('470,130 560,130 470,260', '#ffffff', 0.35)) +
    r(120, 520, 700, 40, p.top, 6) + r(140, 560, 660, 250, before ? p.wall2 : p.furn2, 4) + r(140, 560, 660, 8, '#000000', 0, 0.15) +
    (before ? '' : r(300, 575, 4, 215, '#000000', 0, 0.2) + r(630, 575, 4, 215, '#000000', 0, 0.2) + r(460, 620, 120, 6, p.accent) +
      c(300, 70, 26, p.light, 0.9) + c(980, 70, 26, p.light, 0.9) + r(296, 70, 8, 40, p.furn) + r(976, 70, 8, 40, p.furn)) +
    r(930, 540, 600, 190, p.top, 70) + r(960, 560, 540, 150, mix(p.glass, p.top, 0.4), 60) + r(1440, 400, 14, 160, p.accent, 7) + r(1400, 400, 54, 14, p.accent, 7),
  living: (p, before) => wallAndFloor(p, 720) +
    r(180, 130, 1240, 400, p.glass) + (before ? '' : r(180, 380, 1240, 150, p.green, 0, 0.55) + poly('180,130 600,130 180,420', '#ffffff', 0.2)) +
    r(180, 130, 1240, 14, p.furn) + r(180, 516, 1240, 14, p.furn) + [180, 590, 1000, 1406].map((x) => r(x, 130, 14, 400, p.furn)).join('') +
    (before ? studs(p) : r(60, 560, 12, 160, p.furn) + c(66, 540, 70, p.light, 0.5) + r(1480, 160, 80, 120, p.accent, 3) + r(1494, 176, 52, 88, p.light, 2)) +
    r(300, 780, 1000, 150, mix(p.accent, p.floor, 0.55), 6, 0.8) +
    r(340, 590, 760, 190, before ? p.furn : p.furn2, 30) + r(340, 560, 760, 110, before ? p.furn : p.furn2, 40) + r(370, 640, 300, 110, p.furn, 20, 0.4) + r(770, 640, 300, 110, p.furn, 20, 0.4) +
    r(1160, 660, 150, 90, p.top, 8) + r(1180, 750, 14, 40, p.furn) + r(1276, 750, 14, 40, p.furn),
  exterior: (p, before) => r(0, 0, 1600, 640, p.sky) + (before ? '' : c(1350, 160, 70, p.light, 0.8)) + r(0, 640, 1600, 360, p.green) +
    r(320, 330, 960, 340, before ? p.wall2 : p.wall) + poly('250,340 800,130 1350,340', before ? p.furn : p.furn2) + poly('620,340 800,210 980,340', p.wall, 0.0) +
    r(330, 580, 960, 90, '#000000', 0, 0.12) + r(750, 430, 130, 240, p.accent, 4) + r(770, 450, 90, 80, p.light, 3, 0.7) +
    [[400, 420], [560, 420], [960, 420], [1110, 420]].map(([x, y]) => r(x, y, 110, 140, p.glass, 3) + r(x + 54, y, 3, 140, p.furn) + r(x - 8, y + 140, 126, 10, p.furn)).join('') +
    r(1000, 480, 270, 190, p.furn, 4) + Array.from({ length: 6 }, (_, i) => r(1004, 490 + i * 30, 262, 3, '#000000', 0, 0.2)).join('') +
    poly('740,1000 890,1000 840,670 790,670', p.top, 0.7) + [[170, 500], [1450, 520]].map(([x, y]) => r(x - 8, y, 16, 180, p.furn) + c(x, y - 20, 90, p.green, 1) + c(x - 40, y + 10, 60, p.wall2, 0.25)).join(''),
  deck: (p, before) => r(0, 0, 1600, 700, p.sky) + r(0, 330, 1600, 370, p.green, 0, 0.8) +
    r(0, 120, 520, 560, before ? p.wall2 : p.wall) + r(60, 220, 400, 460, p.glass) + r(255, 220, 10, 460, p.furn) +
    poly('0,680 1600,680 1600,1000 0,1000', before ? mix(p.floor, '#8a8782', 0.5) : p.floor) +
    Array.from({ length: 12 }, (_, i) => poly(`${i * 140},680 ${i * 140 + 4},680 ${i * 150 - 80},1000 ${i * 150 - 84},1000`, '#000000', 0.16)).join('') +
    (before ? r(600, 780, 700, 40, '#b8ad98') : r(600, 560, 14, 150, p.furn) + r(1100, 560, 14, 150, p.furn) + r(560, 540, 600, 12, p.furn) + r(560, 600, 600, 6, p.furn, 0, 0.7) + r(560, 650, 600, 6, p.furn, 0, 0.7) +
      r(700, 740, 400, 120, p.furn2, 20) + r(740, 720, 320, 40, p.accent, 8) + r(1220, 700, 180, 14, p.top) + r(1296, 714, 14, 150, p.furn) + c(1310, 650, 60, p.green)),
  basement: (p, before) => r(0, 0, 1600, 1000, p.wall) + r(0, 0, 1600, 110, p.wall2) +
    Array.from({ length: 9 }, (_, i) => r(i * 200, 0, 12, 110, '#000000', 0, 0.2)).join('') + r(0, 760, 1600, 240, p.floor) +
    (before ? studs(p) + r(1100, 300, 400, 460, '#a9a49a', 0, 0.9) : r(90, 190, 600, 330, '#0f1113', 4) + r(100, 200, 580, 310, mix(p.glass, '#000000', 0.55), 2) + r(60, 580, 660, 22, p.top) + r(60, 602, 660, 170, p.furn2, 3) +
      r(900, 160, 560, 20, p.furn) + r(900, 340, 560, 20, p.furn) + Array.from({ length: 9 }, (_, i) => r(930 + i * 58, 190 + (i % 3) * 8, 36, 150 - (i % 3) * 8, i % 2 ? p.accent : p.furn2, 3)).join('') +
      Array.from({ length: 8 }, (_, i) => r(930 + i * 62, 370 + (i % 2) * 6, 40, 130, i % 3 ? p.furn2 : p.accent, 3)).join('') +
      r(840, 600, 640, 200, p.furn2, 20) + r(880, 570, 560, 70, p.furn2, 24)) +
    (before ? '' : [260, 800, 1240].map((x) => c(x, 150, 16, p.light, 0.9) + poly(`${x - 14},150 ${x + 14},150 ${x + 90},760 ${x - 90},760`, p.light, 0.06)).join('')),
  portrait: (p) => r(0, 0, 800, 1000, p.wall2) + r(0, 600, 800, 400, p.wall, 0) + c(400, 380, 150, mix(p.furn, p.accent, 0.3)) +
    `<path d="M120 1000 q10 -330 280 -330 q270 0 280 330z" fill="${p.furn2}"/>` + r(360, 560, 80, 70, mix(p.furn, p.accent, 0.3)) +
    `<path d="M250 340 q20 -170 150 -170 q140 0 150 170 q-60 -90 -150 -90 q-90 0 -150 90z" fill="${p.furn}"/>`,
};

/**
 * @param {string} kind
 * @param {ArtColors} colors
 * @param {{tone?: 'dark'|'light'|'warm', before?: boolean, flip?: boolean, title?: string}} [opts]
 * @returns {{svg: string, width: number, height: number}}
 */
export function renderScene(kind, colors, opts = {}) {
  const tone = opts.tone || 'light';
  const before = Boolean(opts.before);
  const fn = SCENES[kind];
  if (!fn) throw new Error(`unknown placeholder scene "${kind}" (use one of ${SCENE_KINDS.join(', ')})`);
  const p = palette(colors, tone, before);
  const portrait = kind === 'portrait';
  const w = portrait ? 800 : 1600;
  const h = 1000;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="${(opts.title || 'Illustration').replace(/[<>&"]/g, '')}">${opts.flip ? `<g transform="translate(${w} 0) scale(-1 1)">${fn(p, before)}</g>` : fn(p, before)}</svg>`;
  return { svg, width: w, height: h };
}
