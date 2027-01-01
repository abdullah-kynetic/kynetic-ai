// Part 10 (dashboards): the owner's morning check, module off states and the agency Today numbers.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const RANGE = '/dashboard?from=2026-09-01&to=2026-09-30';
/** Tenant B: base portal and Alex only, so no tasks card and no reviews. */
const OWNER_B = '/tmp/kynetic-crm-e2e-lane-a-owner-b.json';

const region = (page: Page, name: string | RegExp) =>
  page.locator('#main-content').getByRole('region', { name });
const tile = (page: Page, list: string, label: string) =>
  page
    .getByRole('list', { name: list })
    .getByRole('listitem')
    .filter({ has: page.getByText(label, { exact: true }) });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function noViolations(page: Page, what: string) {
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`),
    what
  ).toEqual([]);
}

const smallTargets = (page: Page) =>
  page.locator('#main-content a[href], #main-content button').evaluateAll((elements) =>
    elements.flatMap((element) => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || element.classList.contains('sr-only')) return [];
      return box.width < 44 || box.height < 44
        ? [`${element.textContent?.trim()}: ${Math.round(box.width)}x${Math.round(box.height)}`]
        : [];
    })
  );

test('client dashboard: same numbers, today first, and each number opens its list', async ({
  authenticatedPage: page
}) => {
  await page.goto(RANGE);
  await expect(tile(page, 'Dashboard in numbers', 'Leads')).toContainText('15');
  await expect(tile(page, 'Dashboard in numbers', 'Booked')).toContainText('6');
  await expect(tile(page, 'Dashboard in numbers', 'Booking rate')).toContainText('40%');
  await expect(tile(page, 'Dashboard in numbers', 'Revenue')).toContainText('$1,500');
  await expect(tile(page, 'Calls in numbers', 'Calls')).toContainText('21');
  await expect(tile(page, 'Calls in numbers', 'Reached')).toContainText('10');
  await expect(region(page, /^Today's appointments/)).toContainText('Contact a');
  await expect(region(page, /^Tasks due/)).toBeVisible();
  await expect(region(page, 'Reviews')).toBeVisible();
  await expect(page.locator('#main-content')).not.toContainText(
    /blocked:|could not start|Text failed|Email failed|status unknown/
  );

  await tile(page, 'Calls in numbers', 'Calls').getByRole('link').click();
  await expect(page).toHaveURL(/\/dashboard\/bookings\/calls\?from=2026-09-01&to=2026-09-30/);
  await page.goto(RANGE);
  await tile(page, 'Dashboard in numbers', 'Leads').getByRole('link').click();
  await expect(page).toHaveURL(/\/dashboard\/leads\/contacts\?createdAt=/);
  await page.goto(RANGE);
  await region(page, /^Tasks due/)
    .getByRole('link', { name: 'Open tasks' })
    .click();
  await expect(page).toHaveURL(/\/dashboard\/leads\/tasks$/);
});

test('client dashboard: a module that is off leaves no card and no gap', async ({ browser }) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/dashboard');
    const appointments = region(page, /^Today's appointments/);
    await expect(appointments).toBeVisible();
    await expect(region(page, /^Tasks due/)).toHaveCount(0);
    await expect(region(page, 'Reviews')).toHaveCount(0);
    // The one card left takes the whole row, as wide as the section under it.
    const card = (await appointments.boundingBox())!;
    const below = (await region(page, 'What came in').boundingBox())!;
    expect(Math.abs(card.width - below.width)).toBeLessThanOrEqual(1);
    expect(await sideways(page), `${width} sideways`).toBeLessThanOrEqual(0);
  }
  await context.close();
});

for (const mode of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`home screens pass axe and hold their width, ${mode}, ${width}`, async ({
      authenticatedPage,
      adminPage,
      vaPage
    }) => {
      for (const [who, page, path] of [
        ['client', authenticatedPage, RANGE],
        ['admin', adminPage, '/admin'],
        ['VA', vaPage, '/admin']
      ] as const) {
        await page.addInitScript((value) => localStorage.setItem('theme', value), mode);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize({ width, height: 844 });
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await noViolations(page, who);
        expect(await sideways(page), `${who} sideways`).toBeLessThanOrEqual(0);
        if (width === 390) expect(await smallTargets(page), `${who} targets`).toEqual([]);
      }
    });
  }
}

test('agency Today: each number opens the list behind it, money only for admins', async ({
  adminPage,
  vaPage
}) => {
  await adminPage.goto('/admin');
  const today = adminPage.getByRole('list', { name: 'Today in numbers' });
  await expect(today.getByRole('link')).toHaveCount(4);
  await today.getByRole('link', { name: /Open support requests/ }).click();
  await expect(adminPage).toHaveURL(/\/admin\/(support|help)$/);

  await vaPage.goto('/admin');
  await expect(
    vaPage.getByRole('list', { name: 'Today in numbers' }).getByRole('link')
  ).toHaveCount(2);
  await expect(vaPage.getByRole('list', { name: 'Agency scoreboard' })).toHaveCount(0);
  await expect(
    vaPage.locator(
      '#main-content a[href^="/admin/money"], #main-content a[href^="/admin/sales"], #main-content a[href^="/admin/prospecting"]'
    )
  ).toHaveCount(0);
});
