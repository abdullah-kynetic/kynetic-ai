import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { E2E_MANAGE_PAST_TOKEN, E2E_MANAGE_TOKEN } from './booking-links';

// SPEC-2-03 manage page (/b/<token>). These tests only look and step back, never confirm, so the
// seeded appointment stays as it is on a retry. The confirmed cancel and move are integration tests.
const scan = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

test('SPEC-2-03-A6 the manage page shows the appointment and offers new times without changing it', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/b/${E2E_MANAGE_TOKEN}`);
  await expect(page.getByRole('heading', { name: 'Your appointment' })).toBeVisible();
  await expect(page.getByText('Alamo City Bath Remodeling (demo)')).toBeVisible();
  await expect(page.getByText('Free estimate')).toBeVisible();
  await expect(page.getByText(/ at \d{1,2}:\d{2}\s(AM|PM) C[SD]T/)).toBeVisible();
  expect(await scan(page)).toEqual([]);

  await page.getByRole('button', { name: 'Reschedule' }).click();
  await expect(page.getByRole('heading', { name: 'Pick a new time' })).toBeFocused();
  await expect(page.getByRole('radio').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Move to this time' })).toBeDisabled();
  expect(await scan(page)).toEqual([]);
  await page.getByRole('button', { name: 'Back' }).click();

  await page.getByRole('button', { name: 'Cancel appointment' }).click();
  await expect(page.getByRole('heading', { name: 'Cancel this appointment?' })).toBeFocused();
  await page.getByRole('button', { name: 'Keep my appointment' }).click();

  // opening the page again shows the same, still bookable appointment
  await page.reload();
  await expect(page.getByRole('button', { name: 'Cancel appointment' })).toBeVisible();
});

test('SPEC-2-03-A6 a past appointment shows that it has passed and offers no changes', async ({
  page
}) => {
  await page.goto(`/b/${E2E_MANAGE_PAST_TOKEN}`);
  await expect(page.getByText('This appointment has passed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel appointment' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reschedule' })).toHaveCount(0);
});

test('SPEC-2-03-A7 an unknown link gets the same page as an expired or revoked one', async ({
  page
}) => {
  await page.goto('/b/not-a-real-token-0123456789abcdef');
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await expect(page.getByText('Alamo City Bath Remodeling (demo)')).toHaveCount(0);
  expect(await scan(page)).toEqual([]);
});
