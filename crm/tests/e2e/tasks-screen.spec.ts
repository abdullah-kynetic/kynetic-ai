// SA-09: the tasks page (docs/saas/studio-admin-hq/09-tasks.md). The tasks made here are unassigned
// and searched by their own marker, so they do not show on anyone's "mine" list, and are deleted at
// the end.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const PATH = '/dashboard/leads/tasks';
const MARK = 'SA09';
const LATE = `${MARK} call the sample customer back`;
const SOON = `${MARK} order sample tile`;
const ANY = `${MARK} tidy the sample folder`;
const list = `${PATH}?scope=all&title=${MARK}`;

const local = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 16);

async function addTask(page: Page, title: string, due: string, priority: string) {
  await page.getByRole('button', { name: 'Add task' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add task' });
  await sheet.getByLabel('Title').fill(title);
  if (due) await sheet.getByLabel('Due').fill(due);
  await sheet.getByLabel('Priority').selectOption(priority);
  await sheet.getByLabel('Assigned to').selectOption('');
  await sheet.getByRole('button', { name: 'Add task' }).click();
  await expect(sheet).toBeHidden();
}

const filter = (page: Page, name: string) =>
  page
    .locator('#main-content')
    .getByRole('button', { name: new RegExp(`^${name}`) })
    .first();
const table = (page: Page) => page.getByRole('table', { name: 'Tasks' });
const titles = (page: Page) =>
  table(page).locator('tbody tr td:nth-child(2) button > span:first-child');

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);

test('the task table filters, keeps its filters, edits, completes and deletes', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${PATH}?scope=all`);
  await addTask(page, LATE, local(-3), 'high');
  await addTask(page, SOON, local(20), 'normal');
  await addTask(page, ANY, '', 'low');

  await page.goto(list);
  await expect(titles(page)).toHaveText([LATE, SOON, ANY]);
  await expect(page.locator('h1')).toHaveCount(1);
  expect(await serious(page)).toEqual([]);

  // Status and priority filters live in the address and survive a reload.
  await filter(page, 'Status').click();
  await page.getByRole('menuitemcheckbox', { name: /Overdue/ }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/status=overdue/);
  await expect(titles(page)).toHaveText([LATE]);
  await page.reload();
  await expect(titles(page)).toHaveText([LATE]);
  await page.getByRole('button', { name: 'Reset filters' }).click();
  await expect(page).not.toHaveURL(/status=/);

  await page.goto(list);
  await filter(page, 'Priority').click();
  await page.getByRole('menuitemcheckbox', { name: /Low/ }).click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/priority=low/);
  await expect(titles(page)).toHaveText([ANY]);
  await page.reload();
  await expect(titles(page)).toHaveText([ANY]);

  // The search box and the column sort write the address too.
  await page.goto(`${PATH}?scope=all`);
  await page.getByRole('searchbox', { name: 'Search tasks' }).fill(`${MARK} order`);
  await expect(page).toHaveURL(/title=SA09/);
  await expect(titles(page)).toHaveText([SOON]);
  await page.goto(list);
  await table(page).getByRole('button', { name: 'Task', exact: true }).click();
  await expect(page).toHaveURL(/sort=title\.asc/);
  await expect(titles(page)).toHaveText([LATE, SOON, ANY]);
  await table(page).getByRole('button', { name: 'Task', exact: true }).click();
  await expect(page).toHaveURL(/sort=title\.desc/);
  await expect(titles(page)).toHaveText([ANY, SOON, LATE]);

  // Nothing matches.
  await page.goto(`${list}&status=today`);
  await expect(page.getByRole('heading', { name: 'No tasks match' })).toBeVisible();
  await page.getByRole('link', { name: 'Clear filters' }).click();
  await expect(page).not.toHaveURL(/status=|title=/);

  // The grouped view: the same tasks in the same groups.
  await page.goto(list);
  await page.getByRole('link', { name: 'Groups' }).click();
  await expect(page).toHaveURL(/view=groups/);
  await expect(page.getByRole('region', { name: 'Overdue 1' })).toContainText(LATE);
  await expect(page.getByRole('region', { name: 'Upcoming 2' })).toContainText(SOON);
  await expect(page.getByRole('region', { name: 'Upcoming 2' })).toContainText(ANY);
  expect(await serious(page)).toEqual([]);
  await page.getByRole('link', { name: 'Table', exact: true }).click();
  await expect(titles(page)).toHaveCount(3);

  // The sheet opens and saves.
  await titles(page).filter({ hasText: SOON }).click();
  const sheet = page.getByRole('dialog', { name: 'Edit task' });
  await sheet.getByLabel('Priority').selectOption('high');
  await sheet.getByRole('button', { name: 'Save task' }).click();
  await expect(sheet).toBeHidden();
  await expect(table(page).getByRole('row', { name: new RegExp(SOON) })).toContainText('High');

  // Complete with undo, delete with undo.
  await table(page)
    .getByRole('checkbox', { name: `Complete: ${ANY}` })
    .click();
  await expect(titles(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(titles(page)).toHaveCount(3);
  await table(page)
    .getByRole('button', { name: `Actions for: ${ANY}` })
    .click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(titles(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(titles(page)).toHaveCount(3);

  // Keyboard: a filter opens, ticks and closes; a task opens its sheet and gives focus back.
  await page.goto(list);
  await filter(page, 'Status').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(page.getByRole('menuitemcheckbox', { name: /Overdue/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/status=overdue/);
  await page.keyboard.press('Escape');
  await expect(filter(page, 'Status')).toBeFocused();
  const first = titles(page).first();
  await expect(titles(page)).toHaveCount(1);
  await first.locator('..').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toBeHidden();

  // On a phone the table is a list with 44 px targets and nothing scrolls sideways.
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const url of [list, `${list}&view=groups`]) {
      await page.goto(url);
      await expect(page.getByText(LATE).first()).toBeVisible();
      expect(await noSidewaysScroll(page), `${width} ${url}`).toBe(0);
      expect(await serious(page)).toEqual([]);
    }
  }
  await page.goto(list);
  await expect(table(page)).toBeHidden();
  await filter(page, 'Status').click();
  // The list scales in as it opens, so measure until it has settled.
  await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
  for (const option of await page.getByRole('menuitemcheckbox').all())
    await expect
      .poll(async () => (await option.boundingBox())!.height)
      .toBeGreaterThanOrEqual(43.5);
  await page.keyboard.press('Escape');

  for (const title of [LATE, SOON, ANY]) {
    await page.getByRole('button', { name: `Delete: ${title}` }).click();
    await expect(page.getByRole('button', { name: `Delete: ${title}` })).toHaveCount(0);
  }
});
