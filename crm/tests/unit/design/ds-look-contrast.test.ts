import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// DS-LOOK-A1..A3: the design-system look (docs/design/DESIGN-SYSTEM.md) keeps WCAG 2.2 AA contrast
// in light and dark. Values are read from the shipped CSS, so a token edit that breaks contrast fails here.
const css = readFileSync(join(process.cwd(), 'src/styles/themes/ds-look.css'), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`missing block ${selector}`);
  return css.slice(start, css.indexOf('\n}', start));
}
const light = block("html[data-look='ds'][data-theme='kynetic']");
const dark = block("html[data-look='ds'][data-theme='kynetic'].dark");

function token(scope: string, name: string, fallback: string): string {
  const own = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
  if (own) return own[1]!;
  const base = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(fallback);
  if (!base) throw new Error(`missing token ${name}`);
  return base[1]!;
}
function lum(hex: string): number {
  const channel = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channel[0]! + 0.7152 * channel[1]! + 0.0722 * channel[2]!;
}
function ratio(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const themes = [
  ['light', light],
  ['dark', dark]
] as const;

describe('design-system look contrast', () => {
  for (const [name, scope] of themes) {
    const t = (n: string) => token(scope, n, light);
    it(`DS-LOOK-A1 body and label text reach 4.5:1 on the card and the page in ${name}`, () => {
      for (const surface of ['--ds-bg-primary', '--ds-bg-tertiary']) {
        for (const text of ['--ds-text-primary', '--ds-text-secondary', '--ds-text-tertiary']) {
          expect(ratio(t(text), t(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          ratio(t('--ds-accent-text'), t(surface)),
          `accent text on ${surface}`
        ).toBeGreaterThanOrEqual(4.5);
        expect(ratio(t('--ds-danger'), t(surface)), `danger on ${surface}`).toBeGreaterThanOrEqual(
          4.5
        );
      }
    });
    it(`DS-LOOK-A2 tag text reaches 4.5:1 on its tint in ${name}`, () => {
      for (const color of ['blue', 'orange', 'green', 'red', 'gray', 'purple']) {
        const re = (n: string) => new RegExp(`--ds-tag-${color}-${n}:\\s*(#[0-9a-fA-F]{6})`);
        const scopeText = css.slice(
          css.indexOf(
            name === 'dark' ? '.dark {\n  --ds-tag' : "[data-theme='kynetic'] {\n  --ds-tag"
          )
        );
        const bg = re('bg').exec(scopeText)![1]!;
        const fg = re('text').exec(scopeText)![1]!;
        expect(ratio(fg, bg), `${color} tag in ${name}`).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`DS-LOOK-A3 form-control borders reach 3:1 on the card in ${name}`, () => {
      expect(ratio(t('--input'), t('--ds-bg-primary'))).toBeGreaterThanOrEqual(3);
    });
  }
});
