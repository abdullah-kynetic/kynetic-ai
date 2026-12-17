import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { waitForStreamedContent } from './streaming';

// SPEC-O2-A8 and SPEC-OBS-03: the History tab on a contact and the data viewer work on desktop and
// at 390 px, and pass the accessibility scan.

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const sizes = [
  ['desktop', { width: 1440, height: 1000 }],
  ['390 px', { width: 390, height: 844 }]
] as const;

async function scan(page: Page, label: string) {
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
}

for (const [name, viewport] of sizes) {
  test(`SPEC-O2-A8 the History tab works and is accessible at ${name}`, async ({
    authenticatedPage: page
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/dashboard/contacts');
    const href = await page
      .locator(
        'a[href^="/dashboard/contacts/"]:not([href*="import"]):not([href*="new"]):not([href*="merge"])'
      )
      .first()
      .getAttribute('href');
    await page.goto(href!);
    await waitForStreamedContent(page);
    const card = page.locator('#history');
    await expect(card.getByText('Why things happened')).toBeVisible();
    await expect(card.getByRole('link', { name: 'Blocked sends' })).toBeVisible();
    await card.getByRole('link', { name: 'Blocked sends' }).click();
    await expect(page).toHaveURL(/history=blocked/);
    await page.waitForLoadState('networkidle');
    await scan(page, `history ${name}`);
  });

  test(`SPEC-OBS-03 the data viewer works and is accessible at ${name}`, async ({
    authenticatedPage: page
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/dashboard/data');
    await expect(page.getByRole('heading', { name: 'Your data' })).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Tables' })
      .getByRole('link', { name: 'Contacts' })
      .click();
    await expect(page.getByRole('region', { name: 'Contacts rows' })).toBeVisible();
    await page.getByRole('link', { name: /^Open/ }).first().click();
    await expect(page.getByRole('complementary', { name: 'Row detail' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await scan(page, `viewer ${name}`);
  });
}

test('SPEC-OBS-03-A8 a client owner can export, and the file is a watermarked CSV', async ({
  authenticatedPage: page
}) => {
  const res = await page.context().request.get('/dashboard/data/export?table=contacts');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  expect((await res.text()).split('\n')[0]).toContain('Exported by');
});

test('SPEC-OBS-03 a hidden table is refused for a client', async ({ authenticatedPage: page }) => {
  await page.goto('/dashboard/data?table=users');
  await expect(page.getByText('That table is not available.')).toBeVisible();
});

test('SPEC-OBS-03-A4 the admin viewer masks contact details for a partner', async ({
  vaPage: page
}) => {
  await page.goto('/admin/data');
  const options = await page.locator('#dv-tenant option').allTextContents();
  expect(options.length).toBeGreaterThan(1);
  await page.locator('#dv-tenant').selectOption({ index: 1 });
  await page.getByRole('button', { name: 'Open' }).click();
  await page
    .getByRole('navigation', { name: 'Tables' })
    .getByRole('link', { name: 'Contacts' })
    .click();
  await expect(page.getByText('masked')).toBeVisible();
  await expect(page.getByRole('button', { name: /Show contact details/ })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await scan(page, 'admin viewer');
});
