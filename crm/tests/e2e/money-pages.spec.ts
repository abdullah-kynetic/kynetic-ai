import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { E2E_INVOICE_TOKEN, E2E_QUOTE_TOKEN } from './money-links';

// SPEC-3-04 section 10, SPEC-3-05 section 10, SPEC-3-06 section 10 (T3-D): the customer pages work at
// phone and desktop width, controls are at least 44 px tall, and axe finds nothing serious or critical.
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const serious = async (page: import('@playwright/test').Page) =>
  (await new AxeBuilder({ page }).withTags(axeTags).analyze()).violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical'
  );

for (const [label, size] of [
  ['390 px', { width: 390, height: 844 }],
  ['1280 px', { width: 1280, height: 800 }]
] as const) {
  test(`T3-D quote the public quote page shows the total and a 44 px accept button at ${label}`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await page.goto(`/q/${E2E_QUOTE_TOKEN}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Q-0900');
    await expect(page.getByText('$2,500').first()).toBeVisible();
    const accept = page.getByRole('button', { name: /^Accept quote/ });
    await expect(accept).toBeDisabled();
    expect((await accept.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByLabel('Your full name').fill('Pat Customer');
    await page.getByRole('checkbox').check();
    await expect(accept).toBeEnabled();
  });

  test(`T3-D invoice the public invoice page shows a 44 px pay link at ${label}`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await page.goto(`/i/${E2E_INVOICE_TOKEN}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('INV-0900');
    const pay = page.getByRole('link', { name: /^Pay / });
    await expect(pay).toHaveAttribute('href', 'https://pay.example.test/e2e');
    expect((await pay.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
}

test('T3-D quote a bad quote link shows one plain sentence', async ({ page }) => {
  await page.goto('/q/not-a-real-token');
  await expect(page.getByText('This quote link is not valid.')).toBeVisible();
});

test('T3-D invoice coming back from the payment page only checks, it never marks paid', async ({
  page
}) => {
  await page.goto(`/i/${E2E_INVOICE_TOKEN}?return=1`);
  await expect(page.getByText('Checking your payment…')).toBeVisible();
  await page.goto(`/i/${E2E_INVOICE_TOKEN}`);
  await expect(page.getByRole('link', { name: /^Pay / })).toBeVisible();
});

test('T3-D axe finds no serious or critical violations on the public pages', async ({ page }) => {
  for (const path of [`/q/${E2E_QUOTE_TOKEN}`, `/i/${E2E_INVOICE_TOKEN}`, '/q/bad']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    expect(await serious(page), path).toEqual([]);
  }
});

// Staff screens (tenant A owner). Same bar: nothing serious or critical, controls at least 44 px.
import { test as authed } from './fixtures';

authed(
  'T3-D staff money screens are accessible and their controls are 44 px at 390 px',
  async ({ authenticatedPage: page }) => {
    authed.setTimeout(120_000);
    await page.setViewportSize({ width: 390, height: 844 });
    const visit = async (path: string) => {
      const res = await page.goto(path);
      expect(res?.status(), path).toBeLessThan(400);
      await page.waitForLoadState('networkidle');
      expect(await serious(page), path).toEqual([]);
      const small = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'main button, main a[href], main input:not([type=hidden]):not([type=checkbox]), main select'
          )
        ]
          .filter((el) => {
            const r = (el as HTMLElement).getBoundingClientRect();
            return r.width > 0 && r.height > 0 && r.height < 43.5;
          })
          .map(
            (el) =>
              `${el.tagName} ${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}`
          )
      );
      expect(small, `${path} small controls`).toEqual([]);
    };
    await visit('/dashboard/money/quotes');
    await visit('/dashboard/money/quotes/new');
    await visit('/dashboard/money/invoices');
    await visit('/dashboard/money/invoices/new');
    await page.goto('/dashboard/money/quotes');
    await page.getByRole('link', { name: /Q-0900/ }).click();
    await expect(page.getByRole('heading', { name: /Q-0900/ })).toBeVisible();
    await page.addStyleTag({ content: '#nprogress { display: none !important; }' });
    expect(await serious(page)).toEqual([]);
    await page.goto('/dashboard/money/invoices');
    await page.getByRole('link', { name: /INV-0900/ }).click();
    await expect(page.getByRole('heading', { name: /INV-0900/ })).toBeVisible();
    await page.addStyleTag({ content: '#nprogress { display: none !important; }' });
    expect(await serious(page)).toEqual([]);
  }
);
