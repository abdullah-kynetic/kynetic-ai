import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// The narrowest phone in use is 320 CSS pixels (WCAG 1.4.10 reflow).
const owner = [
  '/dashboard',
  '/dashboard/leads',
  '/dashboard/money/invoices',
  '/dashboard/bookings'
];
const admin = ['/admin', '/admin/money/billing', '/admin/clients/new', '/admin/settings'];

for (const [who, paths] of [
  ['owner', owner],
  ['admin', admin]
] as const) {
  test(`${who} screens fit 320 px and have no axe violations in dark mode`, async ({
    authenticatedPage,
    adminPage
  }) => {
    const page = who === 'owner' ? authenticatedPage : adminPage;
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of paths) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(wide, `${path} sideways scroll`).toBeLessThanOrEqual(0);
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'])
        .analyze();
      expect(
        axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`),
        `${path} accessibility`
      ).toEqual([]);
    }
  });
}

test('a tap on a link moves to the next screen with no script error', async ({
  authenticatedPage: page
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/dashboard/bookings/messages');
  await page.locator('#main-content a[href*="thread="]').first().click();
  await expect(page).toHaveURL(/thread=/);
  expect(errors).toEqual([]);
});
