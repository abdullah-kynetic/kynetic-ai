import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const state = '/tmp/kynetic-crm-e2e-field.json';
test.use({ storageState: state });

async function openVisit(page: import('@playwright/test').Page) {
  await page.goto('/field');
  const link = page.locator('main a[href^="/field/"]').first();
  await expect(link).toBeVisible();
  await link.click();
  await expect(page.getByRole('tab', { name: 'Notes' })).toBeVisible();
}

test('SPEC-6-08-A1: a note added offline is saved on the phone and appears on the server exactly once after reconnect', async ({
  page,
  context
}) => {
  await openVisit(page);
  const text = `Offline note ${Date.now()}`;
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.getByLabel('Add a note').fill(text);
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('🕒 Waiting to upload')).toBeVisible();
  await expect(
    page.getByText(/Offline\. Your notes and photos are saved on this phone/)
  ).toBeVisible();
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  // A second online event must not send it again: the same clientUuid makes a retry safe.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('🕒 Waiting to upload')).toHaveCount(0, { timeout: 15_000 });
  await page.reload();
  await expect(page.getByText(text)).toHaveCount(1);
});

test('SPEC-6-08-A9: signing out with unsent items is blocked with a warning', async ({
  page,
  context
}) => {
  await openVisit(page);
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.getByLabel('Add a note').fill('Unsent note');
  await page.getByRole('button', { name: 'Save note' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'You have unsent work' })).toBeVisible();
  await expect(page).toHaveURL(/\/field\//);
  // Leave nothing behind for other runs: reconnect so the queue drains.
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('🕒 Waiting to upload')).toHaveCount(0, { timeout: 15_000 });
});

test('SPEC-6-08-A10: field screens have no axe violations at 390 px and targets of at least 44 px', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/field');
  await expect(page.locator('main a[href^="/field/"]').first()).toBeVisible();
  for (const label of ['day list', 'notes', 'photos', 'sign-off']) {
    if (label === 'notes') {
      await page.locator('main a[href^="/field/"]').first().click();
      await expect(page.getByRole('tab', { name: 'Notes' })).toBeVisible();
    }
    if (label === 'photos') await page.getByRole('tab', { name: 'Photos' }).click();
    if (label === 'sign-off') await page.getByRole('tab', { name: 'Sign-off' }).click();
    const results = await new AxeBuilder({ page })
      .exclude('#nprogress')
      .withTags(['wcag2a', 'wcag2aa', 'wcag22aa'])
      .analyze();
    expect(
      results.violations,
      `${label}: ${JSON.stringify(results.violations.map((v) => v.id))}`
    ).toEqual([]);
    const short = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          'button, a[href], input:not(.sr-only):not([type=checkbox]), summary'
        )
      ]
        .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0)
        .filter((el) => el.getBoundingClientRect().height < 47.5)
        .map((el) => `${el.tagName} ${el.textContent?.trim().slice(0, 30) ?? ''}`)
    );
    expect(short, `${label} targets under 48px`).toEqual([]);
  }
});
