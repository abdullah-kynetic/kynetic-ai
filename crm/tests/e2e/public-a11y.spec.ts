import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SURFACES } from '../fixtures/public-surfaces';

// SPEC-5-07-A1, A2, A3, A4, A8, A12: every public surface and state, rendered by the real code, is
// scanned in a browser at phone and desktop widths. The pages are script-free, so they are loaded
// as documents with no server needed; the headers and routes are covered by integration tests.

const WIDTHS = [
  ['390 px', 390, 844],
  ['1440 px', 1440, 900]
] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function load(page: Page, html: string) {
  await page.setContent(html, { waitUntil: 'load' });
}

for (const [label, width, height] of WIDTHS) {
  test.describe(`axe at ${label}`, () => {
    test.use({ viewport: { width, height } });
    for (const s of SURFACES) {
      test(`${s.name} has no serious or critical violations`, async ({ page }) => {
        await load(page, s.html);
        const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
        const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(
          bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
        ).toEqual([]);
      });
    }
  });
}

test.describe('no third party, no script (A2, A4)', () => {
  for (const s of SURFACES) {
    test(`${s.name} makes no request outside itself and works with scripts disabled`, async ({
      browser
    }) => {
      const context = await browser.newContext({ javaScriptEnabled: false });
      const page = await context.newPage();
      const outside: string[] = [];
      page.on('request', (r) => {
        if (!r.url().startsWith('data:') && !r.url().startsWith('about:')) outside.push(r.url());
      });
      await load(page, s.html);
      expect(outside).toEqual([]);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await context.close();
    });
  }
});

test.describe('keyboard (A3)', () => {
  for (const name of ['form', 'survey', 'page-remodeler-lead']) {
    test(`${name}: tab order follows the page and focus is visible and not hidden by the bar`, async ({
      page
    }) => {
      await page.setViewportSize({ width: 390, height: 600 });
      await load(page, SURFACES.find((s) => s.name === name)!.html);
      // A radio group is one tab stop, so only its first radio counts.
      const order = await page.evaluate(() => {
        const groups = new Set<string>();
        return [
          ...document.querySelectorAll<HTMLElement>(
            'a[href], button, input:not([type=hidden]), select, textarea'
          )
        ]
          .filter((el) => !el.closest('.hp'))
          .filter((el) => {
            if (!(el instanceof HTMLInputElement) || el.type !== 'radio') return true;
            if (groups.has(el.name)) return false;
            groups.add(el.name);
            return true;
          })
          .map((el) => el.outerHTML.slice(0, 80));
      });
      const seen: string[] = [];
      for (let i = 0; i < order.length; i++) {
        await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement;
          const r = el.getBoundingClientRect();
          const bar = document.querySelector('.bar')?.getBoundingClientRect();
          const outline = getComputedStyle(el).outlineWidth;
          return {
            html: el.outerHTML.slice(0, 80),
            outline: parseFloat(outline),
            hidden: bar ? r.bottom > bar.top && r.top < bar.bottom && !el.closest('.bar') : false
          };
        });
        seen.push(info.html);
        expect(info.outline, `focus ring on ${info.html}`).toBeGreaterThanOrEqual(2);
        expect(info.hidden, `covered by the sticky bar: ${info.html}`).toBe(false);
      }
      expect(seen).toEqual(order);
    });
  }
});

test.describe('reflow, zoom, motion, targets (A8, A12)', () => {
  for (const s of SURFACES) {
    test(`${s.name} has no horizontal scroll at 320 px and at 200 percent text`, async ({
      page
    }) => {
      await page.setViewportSize({ width: 320, height: 640 });
      await load(page, s.html);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
      await page.evaluate(() => (document.documentElement.style.fontSize = '200%'));
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      ).toBe(true);
    });

    test(`${s.name} controls are at least 44 px and links at least 24 px`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await load(page, s.html);
      const small = await page.evaluate(() => {
        const out: string[] = [];
        const hit = (el: Element) => {
          // A radio or checkbox is operated through its wrapping label, which is the target.
          const t = el.closest('label.opt') ?? el;
          return t.getBoundingClientRect();
        };
        for (const el of document.querySelectorAll(
          'button, .btn, input:not([type=hidden]), select, textarea'
        )) {
          if (el.closest('.hp')) continue;
          const r = hit(el);
          if (r.height < 43.5 || r.width < 43.5)
            out.push(`control ${el.outerHTML.slice(0, 60)} ${r.width}x${r.height}`);
        }
        for (const el of document.querySelectorAll('a:not(.btn)')) {
          const r = el.getBoundingClientRect();
          if (r.height < 24) out.push(`link ${el.textContent} ${r.height}`);
        }
        return out;
      });
      expect(small).toEqual([]);
    });
  }

  test('prefers-reduced-motion removes transitions and animations', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await load(page, SURFACES.find((s) => s.name === 'form')!.html);
    const d = await page.evaluate(() => {
      const b = getComputedStyle(document.querySelector('button')!);
      return [b.transitionDuration, b.animationDuration];
    });
    expect(d.every((x) => x === '0s')).toBe(true);
  });
});
