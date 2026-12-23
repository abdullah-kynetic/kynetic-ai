import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { SURFACES } from '../fixtures/public-surfaces';

// SPEC-S4-A5-A12: the quote calculator pages, rendered by the real code, have no serious or critical
// axe violations at 390 and 1280 px. The pages are script-free, so they load as documents.
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

for (const [label, width, height] of [
  ['390 px', 390, 844],
  ['1280 px', 1280, 900]
] as const) {
  test.describe(`SPEC-S4-A5-A12 axe at ${label}`, () => {
    test.use({ viewport: { width, height } });
    for (const s of SURFACES.filter((x) => x.name.startsWith('quote-calc'))) {
      test(`${s.name} has no serious or critical violations`, async ({ page }) => {
        await page.setContent(s.html, { waitUntil: 'load' });
        const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(
          bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
        ).toEqual([]);
      });
    }
  });
}
