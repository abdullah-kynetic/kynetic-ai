import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// DS-LOOK-A1..A2: the design-system look (docs/design/DESIGN-SYSTEM.md) keeps WCAG 2.2 AA text
// contrast in light and dark. Colors are Twenty's display-p3 values, read from the shipped CSS and
// converted to sRGB (clamped), so a token edit that breaks contrast fails here.
const css = readFileSync(join(process.cwd(), 'src/styles/themes/ds-look.css'), 'utf8');

function block(selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`missing block ${selector}`);
  return css.slice(start, css.indexOf('\n}', start));
}
const light = block("html[data-look='ds'][data-theme='kynetic']");
const dark = block("html[data-look='ds'][data-theme='kynetic'].dark");

type Rgb = [number, number, number];
function token(scope: string, name: string): Rgb {
  const m = new RegExp(`${name}:\\s*color\\(display-p3 ([0-9.]+) ([0-9.]+) ([0-9.]+)\\)`).exec(
    scope
  );
  if (!m) throw new Error(`missing token ${name}`);
  return p3ToSrgb([Number(m[1]), Number(m[2]), Number(m[3])]);
}
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
function p3ToSrgb([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const x = 0.4865709 * lr + 0.2656677 * lg + 0.1982173 * lb;
  const y = 0.2289746 * lr + 0.6917385 * lg + 0.0792869 * lb;
  const z = 0.0451134 * lg + 1.0439444 * lb;
  const sr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const sg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const sb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [sr, sg, sb].map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}
function lum([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const themes = [
  ['light', light],
  ['dark', dark]
] as const;

describe('design-system look contrast', () => {
  for (const [name, scope] of themes) {
    const t = (n: string) => token(scope, n);
    it(`DS-LOOK-A1 body, label and link text reach 4.5:1 on the card, header and page in ${name}`, () => {
      for (const surface of ['--ds-bg-primary', '--ds-bg-secondary', '--ds-page']) {
        for (const text of [
          '--ds-text-primary',
          '--ds-text-secondary',
          '--ds-text-tertiary',
          '--ds-accent-text',
          '--ds-danger'
        ]) {
          expect(ratio(t(text), t(surface)), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
    it(`DS-LOOK-A2 tag text reaches 4.5:1 on its tint in ${name}`, () => {
      for (const color of ['blue', 'orange', 'green', 'red', 'gray', 'purple']) {
        expect(
          ratio(t(`--ds-tag-${color}-text`), t(`--ds-tag-${color}-bg`)),
          `${color} tag in ${name}`
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
    it(`DS-LOOK-A3 the solid button label reaches 4.5:1 in ${name}`, () => {
      expect(ratio(t('--ds-inverted-text'), t('--ds-inverted-bg'))).toBeGreaterThanOrEqual(4.5);
    });
  }
});
