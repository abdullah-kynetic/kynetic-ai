import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';

// SPEC-2-01 section 10 booking settings screen. Each test cleans up what it adds, so a retry starts clean.
const scan = async (page: import('@playwright/test').Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

test('SPEC-2-01-A8 an owner adds a closed day in booking settings and removes it again', async ({
  authenticatedPage: page
}) => {
  await page.goto('/dashboard/settings/booking');
  await expect(page.getByRole('heading', { name: 'Booking settings' })).toBeVisible();
  await page.getByRole('tab', { name: 'Hours and exceptions' }).click();
  const list = page.getByRole('list', { name: 'Days off and custom hours' });
  const day = '2099-12-24';
  const row = page.getByRole('listitem').filter({ hasText: `${day} · Everyone · Closed` });
  if (await row.count()) {
    // left over from an earlier try of this test
    await row.getByRole('button', { name: `Remove ${day}` }).click();
    await expect(row).toHaveCount(0);
  }
  await page.getByLabel('Date').fill(day);
  await page.getByLabel('Reason (optional)').fill('Holiday');
  await page.getByRole('button', { name: 'Add day' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Day added.' })).toBeVisible();
  await expect(list.getByText(`${day} · Everyone · Closed · Holiday`)).toBeVisible();
  expect(await scan(page)).toEqual([]);
  await row.getByRole('button', { name: `Remove ${day}` }).click();
  await expect(row).toHaveCount(0);
});

test('SPEC-2-01-A8 a custom-hours day needs a start and an end before the end', async ({
  authenticatedPage: page
}) => {
  await page.goto('/dashboard/settings/booking');
  await page.getByRole('tab', { name: 'Hours and exceptions' }).click();
  await page.getByLabel('Date').fill('2099-12-26');
  await page.getByLabel('Kind').selectOption('custom');
  await page.getByLabel('Opens').fill('15:00');
  await page.getByLabel('Closes').fill('10:00');
  await page.getByRole('button', { name: 'Add day' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'We could not save that. Nothing was changed.' })
  ).toBeVisible();
  await expect(page.getByText('2099-12-26 ·')).toHaveCount(0);
});

test('SPEC-2-01-A8 at phone width the booking settings tabs become a select', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard/settings/booking');
  await expect(page.getByRole('tab', { name: 'Services' })).toBeHidden();
  await page.getByLabel('Section').selectOption('resources');
  await expect(page.getByRole('heading', { name: 'Booking settings' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save weekly hours' }).first()).toBeVisible();
  expect(await scan(page)).toEqual([]);
});

test('SPEC-2-01-A8 View as client shows booking settings read-only', async ({
  adminPage: page
}) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page
    .getByRole('button', { name: 'View as client: Lone Star Kitchen & Bath (demo)' })
    .click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto('/dashboard/settings/booking');
  await expect(page.getByText('Ask an owner or manager to change booking settings.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add service' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Hours and exceptions' }).click();
  await expect(page.getByRole('button', { name: 'Add day' })).toHaveCount(0);
});
