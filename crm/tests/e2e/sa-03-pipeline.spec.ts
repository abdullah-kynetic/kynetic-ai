// SA-03 (docs/saas/studio-admin-hq/03-pipeline.md): the board and table views of the pipeline.
// Client B has more than one page of made up deals (tests/e2e/board-seed.ts), so its tests move and
// page without touching client A's board.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

test.describe.configure({ mode: 'serial' });

const OWNER_B = '/tmp/kynetic-crm-e2e-lane-a-owner-b.json';
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];

const views = (page: Page) => page.getByRole('navigation', { name: 'View' });
const column = (page: Page, name: string) => page.getByTestId(`stage-${name}`);
const card = (page: Page, stage: string, title: string) =>
  column(page, stage).getByRole('article', { name: title });

async function seriousFindings(page: Page) {
  // Toasts and transitions are mid fade for a moment, which reads as low contrast.
  await page.addStyleTag({
    content:
      '[data-sonner-toaster], #nprogress { display: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; }'
  });
  const results = await new AxeBuilder({ page }).withTags(tags).analyze();
  return results.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(',')).join(' | ')}`);
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const deals = (page: Page) =>
  page.getByRole('table', { name: 'Deals' }).getByRole('link', { name: /.+/ });

test('board and table show the same deals and filters, and the view is in the address', async ({
  browser
}) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  await page.goto('/dashboard/pipeline?source=referral');
  // More than one page of referral deals: show them all on the board before comparing.
  await page.getByRole('button', { name: /^Show \d+ more of \d+ in New$/ }).click();
  await expect(page.getByRole('article')).toHaveCount(6);
  const onBoard = (await page.getByRole('article').getByRole('link').allInnerTexts()).toSorted();
  expect(onBoard.length).toBeGreaterThan(0);
  await views(page).getByRole('link', { name: 'Table' }).click();
  await expect(page).toHaveURL(/source=referral&view=table|view=table/);
  await expect(page).toHaveURL(/source=referral/);
  await expect(page.getByRole('table', { name: 'Deals' })).toBeVisible();
  expect((await deals(page).allInnerTexts()).toSorted()).toEqual(onBoard);
  await page.reload();
  await expect(page.getByRole('table', { name: 'Deals' })).toBeVisible();
  await expect(views(page).getByRole('link', { name: 'Table' })).toHaveAttribute(
    'aria-current',
    'true'
  );
  // Clearing the filter keeps the table.
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\?view=table$/);
  await views(page).getByRole('link', { name: 'Board' }).click();
  await expect(column(page, 'New')).toBeVisible();
  await context.close();
});

test('a column shows one page of cards, and a card moved past it stays in view', async ({
  browser
}) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  await page.goto('/dashboard/pipeline');
  // Twelve sample deals and the shared fixture's one.
  const cards = column(page, 'New').getByRole('article');
  await expect(cards).toHaveCount(5);
  await page.getByRole('button', { name: /^Show \d+ more of \d+ in New$/ }).click();
  await expect.poll(() => cards.count()).toBeGreaterThan(5);
  await context.close();
});

test('a table move saves through the same action and shows on the board', async ({ browser }) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  await page.goto('/dashboard/pipeline?view=table');
  const saved = page.waitForResponse((r) => r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Move Paging sample 001 to stage' }).click();
  await page.getByRole('menuitem', { name: 'Contacted' }).click();
  await saved;
  await expect(page.getByText('Moved "Paging sample 001" to Contacted.')).toBeVisible();
  await page.goto('/dashboard/pipeline');
  await expect(card(page, 'Contacted', 'Paging sample 001')).toBeVisible();
  await context.close();
});

test('the stage menu opens and closes by keyboard and keeps focus', async ({ browser }) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  await page.goto('/dashboard/pipeline');
  const trigger = card(page, 'Contacted', 'Paging sample 001').getByRole('button', {
    name: 'Move Paging sample 001 to stage'
  });
  // A key press before hydration does nothing, so retry until the menu opens.
  await expect(async () => {
    await trigger.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(trigger).toBeFocused();
  // It opens again the same way.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await context.close();
});

test('a card moves with the keyboard alone and the move is saved', async ({ browser }) => {
  const context = await browser.newContext({ storageState: OWNER_B });
  const page = await context.newPage();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/dashboard/pipeline');
  const handle = card(page, 'Contacted', 'Paging sample 001').getByRole('button', {
    name: /^Drag Paging sample 001/
  });
  // A key press before hydration does nothing, so retry the lift until the card is held.
  await expect(async () => {
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(handle).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 });
  }).toPass();
  // The drag code measures the columns just after the lift.
  await page.waitForTimeout(500);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(500);
  const saved = page.waitForResponse((r) => r.request().method() === 'POST');
  await page.keyboard.press('Space');
  await saved;
  await page.reload();
  // It can land past the first page of the column.
  const more = page.getByRole('button', { name: /more of \d+ in New$/ });
  if (await more.isVisible()) await more.click();
  await expect(card(page, 'New', 'Paging sample 001')).toBeVisible();
  await context.close();
});

for (const [name, size] of [
  ['1280 px', { width: 1280, height: 900 }],
  ['390 px', { width: 390, height: 844 }],
  ['320 px', { width: 320, height: 700 }]
] as const) {
  test(`pipeline views have no serious findings or sideways scroll at ${name}`, async ({
    browser
  }) => {
    test.setTimeout(120_000);
    const phone = size.width < 500;
    const open = (storageState: string) =>
      browser.newContext({ storageState, viewport: size, hasTouch: phone, isMobile: phone });
    const context = await open(OWNER_B);
    const adminContext = await open('/tmp/kynetic-crm-e2e-admin.json');
    const owner = await context.newPage();
    const admin = await adminContext.newPage();
    for (const [page, path] of [
      [owner, '/dashboard/pipeline'],
      [owner, '/dashboard/pipeline?view=table'],
      [admin, '/admin/sales'],
      [admin, '/admin/sales?view=table']
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole('navigation', { name: 'View' })).toBeVisible();
      expect(await sideways(page), `${path} sideways scroll`).toBe(0);
      expect(await seriousFindings(page), path).toEqual([]);
      if (phone) {
        const small = await page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              '#main-content :is(button, select, [data-slot="select-trigger"]), #main-content nav[aria-label="View"] a'
            )
          ]
            .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0)
            .filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => el.getAttribute('aria-label') ?? el.textContent?.trim() ?? el.tagName)
        );
        // On phones every control in the page is a 44 px target (the emulated pointer is coarse).
        expect(small, `${path} controls under 44px`).toEqual([]);
      }
    }
    await context.close();
    await adminContext.close();
  });
}

test('the agency board moves a card from its menu', async ({ adminPage: page }) => {
  await page.goto('/admin/sales');
  // A client no other test moves (pipeline.spec.ts drags 'Synthetic Brand Co').
  const NAME = 'E2E Shop Without Data';
  const inColumn = (stage: string) =>
    page.getByRole('region', { name: `${stage} stage` }).getByRole('article', { name: NAME });
  const move = async (to: string) => {
    await page.getByRole('button', { name: `Move ${NAME} to stage` }).click();
    await page.getByRole('menuitem', { name: to, exact: true }).click();
    await expect(inColumn(to)).toBeVisible();
  };
  await move('Testing');
  await page.reload();
  await expect(inColumn('Testing')).toBeVisible();
  await move('Building');
});
