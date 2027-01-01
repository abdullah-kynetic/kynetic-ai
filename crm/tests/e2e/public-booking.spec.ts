import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// SPEC-2-02-A10 and A11: the public booking page works at phone and desktop width, by keyboard,
// and has no serious or critical accessibility violations.
const PAGE = '/book/book-demo';

// Tests run in parallel against one calendar, so each takes its own time on the second open day.
async function pickTime(page: Page, index: number) {
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'Alamo City Bath Remodeling (demo)'
  );
  // one service is chosen for the visitor, so the time step shows first
  await expect(page.getByRole('heading', { name: /Pick a time for Free estimate/ })).toBeVisible();
  await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(1).click();
  const times = page.getByRole('group', { name: /^Times on/ }).getByRole('button');
  await expect(times.nth(index)).toBeVisible();
  await times.nth(index).click();
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function fillAndConfirm(page: Page) {
  await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
  await page.getByLabel('Name').fill('Pat Example');
  await page.getByLabel(/^Phone/).fill('(555) 010-0199');
  await page.getByLabel(/What are you planning\?/).fill('Kitchen');
  await page.getByRole('button', { name: 'Confirm booking' }).click();
}

for (const [label, size, slot] of [
  ['390 px', { width: 390, height: 844 }, 0],
  ['1280 px', { width: 1280, height: 800 }, 1]
] as const) {
  test(`SPEC-2-02-A10 booking completes at ${label} with the stub-mode success copy`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await pickTime(page, slot);
    await fillAndConfirm(page);
    await expect(page.getByRole('heading', { name: /You're booked for/ })).toBeVisible();
    await expect(page.getByText('Details are saved with your booking.')).toBeVisible();
  });
}

test('SPEC-2-02-A10 required fields show errors tied to their inputs', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pickTime(page, 2);
  await page.getByLabel('Name').fill('Pat Example');
  await page.getByRole('button', { name: 'Confirm booking' }).click();
  await expect(page.getByText('Enter a phone number or an email address.')).toBeVisible();
  await expect(page.getByLabel(/^Phone/)).toHaveAttribute('aria-describedby', 'phone-err');
});

test('SPEC-2-02-A11 axe finds no serious or critical violations on any step', async ({ page }) => {
  await page.goto(PAGE);
  const times = page.getByRole('group', { name: /^Times on/ }).getByRole('button');
  await expect(times.first()).toBeVisible();
  const scan = async () =>
    (await new AxeBuilder({ page }).analyze()).violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical'
    );
  expect(await scan()).toEqual([]);
  // Late in the day the first open day can have fewer than four times left, so use the second
  // open day, where every time is still free and no other test takes the fourth one.
  await page.getByRole('group', { name: 'Day' }).getByRole('button').nth(1).click();
  await expect(times.nth(3)).toBeVisible();
  await times.nth(3).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
  expect(await scan()).toEqual([]);
});

test('SPEC-2-02-A11 a booking can be made with the keyboard alone', async ({ page }) => {
  await page.goto(PAGE);
  const dayButton = page.getByRole('group', { name: 'Day' }).getByRole('button').nth(1);
  await dayButton.focus();
  await page.keyboard.press('Enter');
  const times = page.getByRole('group', { name: /^Times on/ }).getByRole('button');
  await expect(times.nth(4)).toBeVisible();
  await times.nth(4).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Continue' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Name')).toBeVisible();
  await page.getByLabel('Name').focus();
  await page.keyboard.type('Pat Keyboard');
  await page.keyboard.press('Tab');
  await page.keyboard.type('5550100200');
  await page.getByLabel(/What are you planning\?/).focus();
  await page.keyboard.type('Deck');
  await page.getByRole('button', { name: 'Confirm booking' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: /You're booked for/ })).toBeVisible();
});

test('SPEC-2-02-A9 an unknown business is a 404 page', async ({ page }) => {
  const res = await page.goto('/book/no-such-business');
  expect(res?.status()).toBe(404);
});
