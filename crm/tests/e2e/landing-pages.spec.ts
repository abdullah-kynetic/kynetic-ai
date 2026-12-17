import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { renderTemplate, TEMPLATES } from '../fixtures/public-surfaces';

// SPEC-5-05-A11: every landing page template, rendered by the real code, at phone and desktop width:
// a screenshot for review (attached to the report), an axe scan with no serious or critical finding,
// and a keyboard-only path from the top of the page to the hero call to action.

const ORIGIN = 'https://pages.test';
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const WIDTHS = [
  [390, 844],
  [1440, 900]
] as const;
const CTA = 'Get a free quote';

async function serve(page: Page, html: string) {
  const visited: string[] = [];
  await page.route(`${ORIGIN}/**`, async (route) => {
    visited.push(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  await page.goto(`${ORIGIN}/p/example/page`);
  return visited;
}

for (const key of Object.keys(TEMPLATES)) {
  for (const [width, height] of WIDTHS) {
    test.describe(`SPEC-5-05-A11 ${key} at ${width} px`, () => {
      test.use({ viewport: { width, height } });

      test('SPEC-5-05-A11 screenshot for review and no serious or critical axe finding', async ({
        page
      }, info) => {
        await serve(page, renderTemplate(key).html);
        await info.attach(`${key}-${width}.png`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png'
        });
        const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(
          bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
        ).toEqual([]);
        // Nothing wider than the screen.
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
        ).toBe(true);
      });

      test('SPEC-5-05-A11 keyboard path to the call to action', async ({ page }) => {
        const visited = await serve(page, renderTemplate(key).html);
        let href: string | null = null;
        for (let i = 0; i < 25 && href === null; i++) {
          await page.keyboard.press('Tab');
          href = await page.evaluate((label) => {
            const el = document.activeElement as HTMLAnchorElement | null;
            return el?.tagName === 'A' && el.textContent?.trim() === label
              ? el.getAttribute('href')
              : null;
          }, CTA);
        }
        expect(href, 'the hero button is reached by Tab').not.toBeNull();
        if (href!.startsWith('tel:')) {
          // A phone link hands off to the dialer; the link itself is the path.
          expect(href).toMatch(/^tel:\+?\d+$/);
          return;
        }
        await page.keyboard.press('Enter');
        if (href === '#quote') {
          await expect(page).toHaveURL(/#quote$/);
          await page.keyboard.press('Tab');
          expect(await page.evaluate(() => !!document.activeElement?.closest('#quote'))).toBe(true);
        } else {
          await expect.poll(() => visited.at(-1)).toBe(href);
        }
      });
    });
  }
}
