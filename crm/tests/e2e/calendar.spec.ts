import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './fixtures';
import type { Locator, Page } from '@playwright/test';
import { CAL_APPOINTMENTS as IDS } from './booking-links';

// SPEC-2-04 staff calendar: drag (A2), keyboard move (A4), phone width (A6), read-only view and axe
// (A7). Each test owns one far-future day seeded in tests/e2e/server.ts, so parallel runs never meet.
// Every test puts its appointment back where it found it, so a retry starts from the same state.
const day = (date: string, view = 'day') => `/dashboard/appointments?view=${view}&date=${date}`;
const cellOf = async (card: Locator) =>
  (await card.locator('xpath=ancestor::td[1]').getAttribute('data-cell')) ?? '';
const cell = (page: Page, id: string) => page.locator(`[data-cell="${id}"]`);
// Every seeded appointment belongs to "Contact a", so cards are found by their appointment id.
// Some views also render a hidden copy for the other screen size, so only visible cards count.
const appt = (scope: Page | Locator, id: string) =>
  scope.locator(`[data-appointment-id="${id}"]`).filter({ visible: true });
const READ_ONLY = 'You can view but not change the calendar.';

test('SPEC-2-04-A2 dragging a card to a free hour moves it and updates the list', async ({
  authenticatedPage: page
}) => {
  // Tall enough that every hour cell is on screen: a drag that has to scroll the page drops nowhere.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await page.goto(day('2099-03-02'));
  const card = appt(page, IDS.drag);
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('draggable', 'true');
  const home = await cellOf(card);

  // Onto a taken hour: the card snaps back and the banner names the other appointment.
  await card.dragTo(cell(page, '2099-03-02T11'));
  await expect(page.getByRole('alert').filter({ hasText: 'That time overlaps' })).toContainText(
    /That time overlaps Contact a at 11:00 AM\. Pick another time\./
  );
  expect(await cellOf(card)).toBe(home);

  // Onto a free hour: moved, with a toast that offers Undo.
  await card.dragTo(cell(page, '2099-03-02T14'));
  await expect(page.getByText(/Moved to 2:00 PM/)).toBeVisible();
  await expect(appt(cell(page, '2099-03-02T14'), IDS.drag)).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Move undone')).toBeVisible();
  await expect(appt(cell(page, home), IDS.drag)).toBeVisible();

  // The agenda list shows the new time after a move.
  await card.dragTo(cell(page, '2099-03-02T15'));
  await expect(page.getByText(/Moved to 3:00 PM/)).toBeVisible();
  await page.goto(day('2099-03-02', 'agenda'));
  await expect(appt(page, IDS.drag)).toContainText(/3:00\sPM/);

  // Put it back for the next run.
  await page.goto(day('2099-03-02'));
  await appt(page, IDS.drag).dragTo(cell(page, home));
  await expect(appt(cell(page, home), IDS.drag)).toBeVisible();
});

test('SPEC-2-04-A4 an appointment can be moved with the keyboard alone', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(day('2099-03-03'));
  const card = appt(page, IDS.keyboard);
  await expect(card).toBeVisible();
  const home = await cellOf(card);

  const moveTo = async (time: string) => {
    await appt(page, IDS.keyboard).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('New start time').focus();
    await dialog.getByLabel('New start time').fill(time);
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
  };

  await moveTo('13:00');
  await expect(page.getByText(/Moved to 1:00 PM/)).toBeVisible();
  await expect(appt(cell(page, '2099-03-03T13'), IDS.keyboard)).toBeVisible();

  await moveTo(`${home.slice(-2)}:00`);
  await expect(appt(cell(page, home), IDS.keyboard)).toBeVisible();
});

test('SPEC-2-04-A6 at 390 px the calendar offers agenda and day, no drag, and drawer actions', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(day('2099-03-04', 'week'));
  // Scoped to the page body: while the page streams in, React can hold a hidden copy of the
  // notice outside it for a moment.
  await expect(
    page.locator('#main-content').getByText('Week view needs a wider screen.', { exact: false })
  ).toBeVisible();
  await expect(page.getByRole('link', { name: /^week$/i })).toBeHidden();
  await expect(page.getByRole('link', { name: /^month$/i })).toBeHidden();
  await expect(page.getByRole('link', { name: /^agenda$/i })).toBeVisible();
  await expect(page.getByRole('link', { name: /^day$/i })).toBeVisible();

  await page.goto(day('2099-03-04'));
  const card = appt(page, IDS.phone);
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('draggable', 'false');
  const home = await cellOf(card);

  await card.click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  for (const name of ['Move', 'Mark completed', 'Mark no show', 'Cancel appointment'])
    await expect(drawer.getByRole('button', { name, exact: true })).toBeVisible();
  await drawer.getByLabel('New start time').fill('10:00');
  await drawer.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByText(/Moved to 10:00 AM/)).toBeVisible();
  await expect(appt(cell(page, '2099-03-04T10'), IDS.phone)).toBeVisible();

  await appt(page, IDS.phone).click();
  await page
    .getByRole('dialog')
    .getByLabel('New start time')
    .fill(`${home.slice(-2)}:00`);
  await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click();
  await expect(appt(cell(page, home), IDS.phone)).toBeVisible();
});

test('SPEC-2-04-A7 a read-only viewer cannot move anything', async ({ adminPage: page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/admin');
  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page
    .getByRole('button', { name: 'View as client: Lone Star Kitchen & Bath (demo)' })
    .click();
  await expect(page).toHaveURL(/\/dashboard/);

  await page.goto(day('2099-03-05'));
  await expect(page.getByText(READ_ONLY).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Book' })).toHaveCount(0);
  const card = appt(page, IDS.viewer);
  await expect(card).toHaveAttribute('draggable', 'false');
  const home = await cellOf(card);
  await card.dragTo(cell(page, '2099-03-05T14'));
  expect(await cellOf(appt(page, IDS.viewer))).toBe(home);

  await card.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(READ_ONLY);
  await expect(dialog.getByRole('button', { name: 'Move', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Mark completed' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Cancel appointment' })).toHaveCount(0);
});

test('SPEC-2-04-A7 axe finds no serious or critical violations on agenda, day and week', async ({
  authenticatedPage: page
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const view of ['agenda', 'day', 'week']) {
    await page.goto(day('2099-03-05', view));
    await expect(appt(page, IDS.viewer)).toBeVisible();
    const violations = (await new AxeBuilder({ page }).analyze()).violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical'
    );
    expect(violations, view).toEqual([]);
  }
});
