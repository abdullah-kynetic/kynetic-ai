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

test.describe('SPEC-5-07-A3 keyboard', () => {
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

// SPEC-5-07-A3, completion half: a person with only a keyboard can fill in and send the form and the
// survey, and the page CTA takes them to the form. The page is served from a routed origin so the
// native POST can be caught; nothing leaves the browser.
const ORIGIN = 'https://public.test';

async function serve(page: Page, path: string, html: string) {
  const posts: string[] = [];
  await page.route(`${ORIGIN}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      posts.push(req.postData() ?? '');
      return route.fulfill({ contentType: 'text/html', body: '<h1>Thank you</h1>' });
    }
    return route.fulfill({ contentType: 'text/html', body: html });
  });
  await page.goto(`${ORIGIN}${path}`);
  return posts;
}

/** Tabs through the page, filling each stop by keyboard, and presses Enter on the send button. */
async function completeByKeyboard(page: Page, values: Record<string, string>) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab');
    const el = await page.evaluate(() => {
      const e = document.activeElement as HTMLInputElement;
      return {
        tag: e.tagName.toLowerCase(),
        type: (e.getAttribute('type') ?? '').toLowerCase(),
        name: e.getAttribute('name') ?? ''
      };
    });
    if (el.tag === 'button') {
      // Wait for the routed answer, not the request: the route handler records the POST before it
      // answers, so the record is there once the response arrives.
      await Promise.all([
        page.waitForResponse((r) => r.request().method() === 'POST'),
        page.keyboard.press('Enter')
      ]);
      return;
    }
    if (el.tag === 'select') await page.keyboard.press('ArrowDown');
    else if (el.type === 'checkbox' || el.type === 'radio') await page.keyboard.press('Space');
    else if (el.tag === 'input' || el.tag === 'textarea')
      await page.keyboard.type(values[el.name] ?? 'Fine');
  }
  throw new Error('the send button was never reached by Tab');
}

test.describe('SPEC-5-07-A3 keyboard-only completion', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the form is filled in and sent with the keyboard alone', async ({ page }) => {
    const html = SURFACES.find((s) => s.name === 'form')!.html;
    const posts = await serve(page, '/f/example/quote', html);
    await completeByKeyboard(page, {
      name: 'Dana',
      phone: '5555550123',
      email: 'dana@example.test',
      notes: 'New roof'
    });
    await expect.poll(() => posts.length).toBe(1);
    const body = new URLSearchParams(posts[0]);
    expect(body.get('name')).toBe('Dana');
    expect(body.get('phone')).toBe('5555550123');
    expect(body.get('email')).toBe('dana@example.test');
    expect(body.get('kind')).toBeTruthy();
    expect(body.get('notes')).toBe('New roof');
    expect(body.get('consent_sms_marketing')).toBe('1');
  });

  test('the survey is answered and sent with the keyboard alone', async ({ page }) => {
    const html = SURFACES.find((s) => s.name === 'survey')!.html;
    const posts = await serve(page, '/s/token', html);
    await completeByKeyboard(page, {});
    await expect.poll(() => posts.length).toBe(1);
    expect(new URLSearchParams(posts[0]).get('experience')).toBeTruthy();
  });

  test('the page CTA is reached by Tab and Enter moves focus to the form', async ({ page }) => {
    const html = SURFACES.find((s) => s.name === 'page-remodeler-lead')!.html;
    await serve(page, '/p/example/remodeler-lead', html);
    let found = false;
    for (let i = 0; i < 20 && !found; i++) {
      await page.keyboard.press('Tab');
      found = await page.evaluate(
        () => (document.activeElement as HTMLElement).getAttribute('href') === '#quote'
      );
    }
    expect(found).toBe(true);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#quote$/);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('#quote'))).toBe(true);
  });
});

test.describe('SPEC-5-07-A8/A12 reflow, zoom, motion, targets', () => {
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
      // Nothing is cut off: no box that hides its overflow holds more than it shows. Boxes of one
      // pixel or less are the visually hidden helpers, which hide on purpose.
      const clipped = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('body *')]
          .filter((el) => !el.closest('.hp'))
          .filter((el) => el.clientWidth > 1 && el.clientHeight > 1)
          .filter((el) => {
            const cs = getComputedStyle(el);
            const hides = (v: string) => v === 'hidden' || v === 'clip';
            return (
              (hides(cs.overflowX) && el.scrollWidth > el.clientWidth + 1) ||
              (hides(cs.overflowY) && el.scrollHeight > el.clientHeight + 1)
            );
          })
          .map((el) => el.outerHTML.slice(0, 80))
      );
      expect(clipped).toEqual([]);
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
          if (r.height < 24 || r.width < 24)
            out.push(`link ${el.textContent} ${r.width}x${r.height}`);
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
