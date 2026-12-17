import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

const T = '11111111-1111-4111-8111-111111111111';

test('SPEC-7-08-A15 platform health, client detail and database size work on desktop and phone widths', async ({
  adminPage: page
}) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of [
      '/admin/clients/health',
      `/admin/clients/health/${T}`,
      '/admin/clients/db-size',
      '/admin/clients/cost'
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const axe = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(axe.violations, `${path} at ${width}px`).toEqual([]);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        `${path} horizontal overflow at ${width}px`
      ).toBe(true);
    }
  }
  await page.goto('/admin/clients/health');
  await expect(page.locator('nav[aria-label="Clients pages"] a[aria-current="page"]')).toHaveText(
    'Health'
  );
  expect(errors).toEqual([]);
});
