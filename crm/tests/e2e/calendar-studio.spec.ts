// SA-05: the appointments calendar in the Studio Admin look (docs/saas/studio-admin-hq/05-calendar.md).
// Bookings made here use far-future days of their own and are cancelled again.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const day = (date: string, view = 'day') => `/dashboard/appointments?view=${view}&date=${date}`;
const chips = (page: Page, cell: string) =>
  page.locator(`[data-cell="${cell}"] [data-appointment-id]`);
// US clocks go forward on Sunday 2097-03-10: one Friday before it and one Monday after it.
const BEFORE = '2097-03-08';
const AFTER = '2097-03-11';

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Visible links, buttons and fields on the page body under 44 px in either direction. */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '#main-content a[href], #main-content button, #main-content input:not([type="hidden"]), [role="dialog"] a[href], [role="dialog"] button, [role="dialog"] input'
      )
    ]
      .filter((el) => !el.closest('[data-slot="breadcrumb"]'))
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5))
      .map(({ el, box }) => `${el.tagName} ${el.textContent?.trim()} ${box.width}x${box.height}`)
  );

async function axe(page: Page, label: string) {
  await page.addStyleTag({
    content:
      '#nprogress { display: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; }'
  });
  const violations = (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  expect(violations, label).toEqual([]);
}

/** Cancels whatever sits on a day, so a retry starts from an empty one. */
async function clearDay(page: Page, date: string) {
  await page.goto(day(date));
  const cards = page.locator('[data-appointment-id]');
  while ((await cards.count()) > 0) {
    const before = await cards.count();
    await cards.first().click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Cancel appointment' }).click();
    await sheet.getByRole('button', { name: 'Yes, cancel it' }).click();
    await expect(sheet).toBeHidden();
    await expect(cards).toHaveCount(before - 1);
  }
}

async function book(page: Page, date: string, from: string, to: string) {
  await page.getByLabel('Contact').fill('Contact a');
  await page
    .getByRole('button', { name: /Contact a/ })
    .first()
    .click();
  await page.getByLabel('Start time').fill(`${date}T${from}`);
  await page.getByLabel('End time').fill(`${date}T${to}`);
  await page.getByRole('button', { name: 'Book', exact: true }).click();
}

test('SA-05 J2 a booking lands in its business-zone hour on both sides of the clock change', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize(DESKTOP);
  await clearDay(page, BEFORE);
  await clearDay(page, AFTER);

  for (const date of [BEFORE, AFTER]) {
    await page.goto(day(date));
    await book(page, date, '09:00', '10:00');
    // 9 AM typed is the 9 AM row, although the server and this browser are not in Los Angeles.
    await expect(chips(page, `${date}T09`)).toHaveCount(1);
    await expect(chips(page, `${date}T09`)).toContainText('9:00 AM');
  }

  // The week that contains the change and the week after it keep the same row.
  await page.goto(day(BEFORE, 'week'));
  await expect(chips(page, `${BEFORE}T09`)).toContainText('9:00 AM');
  await page.getByRole('link', { name: 'Next', exact: true }).click();
  await expect(chips(page, `${AFTER}T09`)).toContainText('9:00 AM');
  // One list across the change.
  await page.goto(day(BEFORE, 'agenda'));
  await expect(page.locator('[data-appointment-id]')).toHaveCount(2);
  for (const card of await page.locator('[data-appointment-id]').all())
    await expect(card).toContainText(/9:00\sAM/);

  // The sheet names the day and time, and leads to the contact, which records the booking.
  await page.locator('[data-appointment-id]').first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Friday, March 8, 2097');
  await expect(sheet).toContainText('America/Los_Angeles');
  await expect(sheet).toContainText('Your team');
  await sheet.getByRole('link', { name: 'Open contact' }).click();
  await expect(page).toHaveURL(/\/contacts\/[0-9a-f-]{36}/);
  await expect(page.getByText('Appointment booked').first()).toBeVisible();

  await clearDay(page, BEFORE);
  await clearDay(page, AFTER);
});

test('SA-05 a refused booking says why and keeps what was typed', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(day('2097-04-02'));
  // 2097-04-02 is a Tuesday; 3 AM is outside business hours.
  await book(page, '2097-04-02', '03:00', '04:00');
  await expect(
    page.getByRole('alert').filter({ hasText: 'That could not be booked' })
  ).toBeVisible();
  await expect(page.getByLabel('Start time')).toHaveValue('2097-04-02T03:00');
  await expect(page.locator('[data-appointment-id]')).toHaveCount(0);
});

test('SA-05 view switch, mini month, type filter and month chip', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize(DESKTOP);
  // The seeded day of SPEC-2-04-A7; nothing here changes it.
  await page.goto(day('2099-03-05', 'month'));
  await expect(page.getByText('March 2099').first()).toBeVisible();
  const picker = page.getByRole('navigation', { name: 'Pick a date' });
  await expect(picker.locator('a[aria-current="date"]')).toContainText('5');

  await page.getByRole('link', { name: 'Hide Your team' }).click();
  await expect(page).toHaveURL(/hide=team/);
  await expect(page.getByText('No appointments in this window.')).toBeVisible();
  await expect(page.getByText('Turn a type back on under Booked by to see them.')).toBeVisible();
  await page.getByRole('link', { name: 'Show Your team' }).click();
  await expect(page).not.toHaveURL(/hide=/);

  // A month chip opens that day with the appointment's sheet.
  await page.locator('#main-content a[href*="date=2099-03-05"][href*="open="]').click();
  await expect(page).toHaveURL(/view=day/);
  await expect(page.getByRole('dialog')).toContainText('Contact a');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  await picker.getByRole('link', { name: /March 12/ }).click();
  await expect(page).toHaveURL(/view=day&date=2099-03-12/);
});

for (const width of [390, 320]) {
  test(`SA-05 J11 at ${width} px the side panel is its own screen with a way back`, async ({
    authenticatedPage: page
  }) => {
    await page.setViewportSize({ width, height: PHONE.height });
    await page.goto(day('2099-03-05'));
    const picker = page.getByRole('navigation', { name: 'Pick a date' });
    await expect(picker).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: 'Dates and filters' }).click();
    await expect(picker).toBeVisible();
    await expect(page.locator('[data-appointment-id]').filter({ visible: true })).toHaveCount(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    // Seven day links share 320 px, so they are 45 px wide there and 44 px tall.
    expect(await smallTargets(page)).toEqual([]);
    await page.getByRole('button', { name: 'Back to calendar' }).click();
    await expect(picker).toBeHidden();

    await page.getByRole('button', { name: 'Book appointment' }).click();
    await expect(page.getByLabel('Contact')).toBeFocused();
    for (const name of ['Start time', 'End time'])
      await expect(page.getByLabel(name)).toHaveCSS('font-size', '16px');
    await page.getByRole('button', { name: 'Back to calendar' }).click();

    await page.locator('[data-appointment-id]').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await expect(page.getByLabel('New date')).toHaveCSS('font-size', '16px');
    expect(await smallTargets(page)).toEqual([]);
  });
}

test('SA-05 view as a client shows filters but no booking', async ({ adminPage: page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/admin');
  await expect(async () => {
    await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
    await expect(page.getByRole('dialog', { name: 'Sidebar' })).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page.getByRole('button', { name: 'View as client: Synthetic Brand Co' }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto(day('2099-03-05'));
  await expect(page.getByRole('button', { name: 'Book appointment' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Dates and filters' }).click();
  await expect(page.getByRole('navigation', { name: 'Pick a date' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Book/ })).toHaveCount(0);
});

for (const mode of ['light', 'dark'] as const) {
  test(`SA-05 axe: month, sheet and phone panel in ${mode} mode`, async ({
    authenticatedPage: page
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript((value) => localStorage.setItem('theme', value), mode);
    await page.setViewportSize(DESKTOP);
    await page.goto(day('2099-03-05', 'month'));
    await axe(page, 'month');
    await page.goto(day('2099-03-05', 'week'));
    await axe(page, 'week');
    await page.locator('[data-appointment-id]').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await axe(page, 'sheet');
    await page.setViewportSize(PHONE);
    await page.goto(`${day('2099-03-05', 'agenda')}&panel=open`);
    await axe(page, 'phone panel');
    await page.goto(day('2099-03-05', 'agenda'));
    await axe(page, 'phone agenda');
  });
}
