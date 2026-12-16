import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// SPEC-1-07-A6 and O-1 screens: the inbox, the log tab and the staff runs list pass the WCAG 2.2 A/AA
// scan on desktop and at 390 px, with no horizontal overflow and 44 px minimum controls.

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const sizes = [
  ['desktop', { width: 1440, height: 1000 }],
  ['390 px', { width: 390, height: 844 }]
] as const;

async function scan(page: Page, label: string) {
  await page.waitForLoadState('networkidle');
  await page.mouse.move(0, 0);
  await page.addStyleTag({
    content:
      '#nprogress { display: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; }'
  });
  const results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  expect(
    results.violations.map(
      (v) => `${label}: ${v.id} ${v.nodes.map((n) => n.target.join(',')).join(' | ')}`
    )
  ).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, `${label}: horizontal overflow`).toBeLessThanOrEqual(0);
  const small = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'main button, main a[data-thread-row], main select, main textarea'
      )
    ]
      .map((el) => ({ el, r: (el as HTMLElement).getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0 && r.height < 43.5)
      .map(({ el }) => el.outerHTML.slice(0, 80))
  );
  expect(small, `${label}: controls under 44px`).toEqual([]);
}

for (const [label, size] of sizes) {
  test(`SPEC-1-07-A6 inbox and log pass the scan (${label})`, async ({
    authenticatedPage: page
  }) => {
    await page.setViewportSize(size);
    await page.goto('/dashboard/messages');
    await expect(
      page
        .getByRole('heading', { name: 'Messages', level: 1 })
        .or(page.getByText('Messages').first())
    ).toBeVisible();
    await scan(page, `inbox ${label}`);
    const row = page.locator('a[data-thread-row]').first();
    if (await row.count()) {
      await row.click();
      await expect(page.getByRole('region', { name: 'Conversation', exact: true })).toBeVisible();
      await scan(page, `inbox thread ${label}`);
    }
    await page.goto('/dashboard/messages?view=log');
    await scan(page, `message log ${label}`);
  });

  test(`O-1 staff runs list passes the scan (${label})`, async ({ adminPage: page }) => {
    await page.setViewportSize(size);
    await page.goto('/admin/runs');
    await expect(page.getByRole('heading', { name: 'Runs' }).first()).toBeVisible();
    await scan(page, `runs ${label}`);
  });
}
