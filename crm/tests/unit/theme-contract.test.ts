import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import allow from './theme-contract.allow.json';

// Screens take their colors from styles/themes/kynetic.css only (DESIGN_SYSTEM "Tokens in code").
// A hex value that is data, or that must work without the theme, goes in theme-contract.allow.json
// with a reason. A raw Tailwind palette class is never allowed.
const root = fileURLToPath(new URL('../../', import.meta.url));

const PALETTE =
  /-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}(?!\d)/g;
const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g;

type Hit = { file: string; line: number; text: string; values: string[] };

function scan(pattern: RegExp): Hit[] {
  const hits: Hit[] = [];
  for (const name of readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.tsx')) continue;
    const path = join(root, 'src', name);
    const file = relative(root, path).replaceAll('\\', '/');
    readFileSync(path, 'utf8')
      .split('\n')
      .forEach((text, i) => {
        const values = text.match(pattern);
        if (values) hits.push({ file, line: i + 1, text, values: [...values] });
      });
  }
  return hits;
}

const show = (h: Hit) => `${h.file}:${h.line} ${h.values.join(' ')}`;
const covers = (entry: (typeof allow.hex)[number], h: Hit) =>
  entry.file === h.file &&
  h.text.includes(entry.line) &&
  entry.values.join() === h.values.join();

/** Custom properties declared in the first block that starts with `selector {`. */
function tokens(css: string, selector: string): Set<string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`kynetic.css has no "${selector}" block`);
  const body = css.slice(start, css.indexOf('\n}', start)).replaceAll(/\/\*[\s\S]*?\*\//g, '');
  return new Set([...body.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
}

describe('theme contract', () => {
  it('the patterns catch raw colors and pass token classes', () => {
    for (const bad of ['bg-zinc-100', 'dark:text-red-500/50', 'border-t-amber-500'])
      expect(bad.match(PALETTE), bad).not.toBeNull();
    for (const bad of ['#fff', 'bg-[#D9662A]', "'#14100c80'"])
      expect(bad.match(HEX), bad).not.toBeNull();
    for (const good of ['bg-muted', 'text-warning', 'bg-neutral-soft', 'fill-chart-1'])
      expect(good.match(PALETTE), good).toBeNull();
    expect('href="#main-content" &#39;'.match(HEX)).toBeNull();
  });

  it('no .tsx file uses a raw Tailwind palette class', () => {
    expect(scan(PALETTE).map(show)).toEqual([]);
  });

  it('no .tsx file has a hex color outside the allow list', () => {
    const unlisted = scan(HEX).filter((h) => !allow.hex.some((e) => covers(e, h)));
    expect(unlisted.map(show)).toEqual([]);
  });

  it('every allow list entry has a reason and still matches exactly one line', () => {
    const hits = scan(HEX);
    for (const entry of allow.hex) {
      expect(entry.reason.trim(), entry.file).not.toBe('');
      expect(hits.filter((h) => covers(entry, h)).length, `${entry.file}: ${entry.line}`).toBe(1);
    }
  });

  it('every light mode token has a dark mode value', () => {
    const css = readFileSync(join(root, 'src/styles/themes/kynetic.css'), 'utf8');
    const light = tokens(css, "\n[data-theme='kynetic']");
    const dark = tokens(css, "[data-theme='kynetic'].dark");
    const shared = Object.keys(allow.modeIndependentTokens);
    const isShared = (t: string) =>
      shared.some((s) => (s.endsWith('-') || s === '--radius' ? t.startsWith(s) : t === s));
    expect(light.size).toBeGreaterThan(30);
    expect([...light].filter((t) => !dark.has(t) && !isShared(t))).toEqual([]);
  });
});
