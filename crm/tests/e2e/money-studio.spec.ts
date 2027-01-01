import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { E2E_ACCEPT_TOKEN } from './money-links';

// SA-06 (docs/saas/studio-admin-hq/06-money.md): the money screens in the Studio Admin look. J3 and J11,
// print, and the rule that the preview computes no money.
const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(axeTags).analyze()).violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`);

const main = (page: Page) => page.locator('#main-content');
const noSidewaysScroll = async (page: Page, path: string) => {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(over, `${path} scrolls sideways`).toBeLessThanOrEqual(0);
};
const visit = async (page: Page, path: string) => {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: '#nprogress { display: none !important; }' });
};

test('SA-06 J3 schedule, accept, deposit invoice and payment show the same amounts everywhere', async ({
  authenticatedPage: page,
  browser
}) => {
  test.setTimeout(90_000);
  await visit(page, '/dashboard/money/quotes');
  const quoteRow = main(page).getByRole('link', { name: /Q-0901/ });
  await expect(quoteRow).toContainText('$1,234.50');
  await quoteRow.click();
  await expect(page.getByRole('heading', { name: /Q-0901/ })).toBeVisible();
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(page.getByRole('button', { name: 'Activate schedule' })).toBeVisible();

  const customer = await browser.newPage();
  await customer.goto(`/q/${E2E_ACCEPT_TOKEN}`);
  await expect(customer.getByText('$1,234.50').first()).toBeVisible();
  await customer.getByLabel('Your full name').fill('Sample Customer');
  await customer.getByRole('checkbox').check();
  await customer.getByRole('button', { name: /^Accept quote/ }).click();
  await expect(customer.getByText('Thank you. Your acceptance is recorded.')).toBeVisible();
  await customer.close();

  // Activating after the acceptance drafts the deposit.
  await page.reload();
  await page.getByRole('button', { name: 'Activate schedule' }).click();
  await expect(page.getByRole('button', { name: 'Cancel schedule' })).toBeVisible();

  // The 30 percent deposit arrives as a draft. The server did the arithmetic: 370.35.
  await visit(page, '/dashboard/money/invoices?status=draft');
  await main(page)
    .getByRole('link', { name: /\$370\.35/ })
    .click();
  await page.getByRole('button', { name: 'Issue invoice' }).click();
  const heading = page.getByRole('heading', { level: 2, name: /^INV-/ });
  await expect(heading).toBeVisible();
  const number = (await heading.innerText()).trim();
  await page.getByRole('button', { name: 'Record a payment' }).click();
  await page.getByLabel('Amount', { exact: true }).fill('370.35');
  await page.getByRole('button', { name: 'Record payment', exact: true }).click();
  const paper = page.locator('[data-print-paper]');
  await expect(paper.getByText('Paid', { exact: true }).first()).toBeVisible();
  await expect(paper).toContainText('$370.35');
  await expect(page.getByRole('region', { name: 'Payments' })).toContainText('$370.35 by cash');

  await visit(page, '/dashboard/money/invoices?status=paid');
  const row = main(page).getByRole('link', { name: new RegExp(number) });
  await expect(row).toContainText('$370.35');
  await expect(row).toContainText('Paid');
});

test('SA-06 the preview repeats what is typed and computes no amounts', async ({
  authenticatedPage: page
}) => {
  await visit(page, '/dashboard/money/invoices/new');
  await page.getByLabel('Description, item 1').fill('Sample item');
  await page.getByLabel('Quantity, item 1').fill('3');
  await page.getByLabel('Unit price in dollars, item 1').fill('123.45');
  await page.getByLabel('Terms (shown to your customer)').fill('Sample terms.');
  const preview = page.getByRole('region', { name: 'Preview' });
  await expect(preview).toContainText('Sample item');
  await expect(preview).toContainText('3 × $123.45');
  await expect(preview).toContainText('Sample terms.');
  await expect(preview).not.toContainText('370.35');
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('Description, item 2').fill('Second sample');
  await page.getByRole('button', { name: 'Remove item 1' }).click();
  await expect(page.getByLabel('Description, item 1')).toHaveValue('Second sample');
  await expect(preview).not.toContainText('Sample item');
});

test('SA-06 J11 money screens fit a phone, filter by status and pass axe in both themes', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(150_000);
  for (const theme of ['light', 'dark'] as const) {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const path of [
        '/dashboard/money/quotes',
        '/dashboard/money/invoices',
        '/dashboard/money/invoices/new',
        '/dashboard/money/quotes/new',
        '/dashboard/money/tax',
        '/dashboard/money/collections'
      ]) {
        await visit(page, path);
        await noSidewaysScroll(page, path);
        expect(await serious(page), `${path} ${theme} ${width}`).toEqual([]);
      }
      await visit(page, '/dashboard/money/invoices');
      await main(page)
        .getByRole('link', { name: /INV-0900/ })
        .click();
      await expect(page.getByRole('heading', { name: /INV-0900/ })).toBeVisible();
      await page.waitForLoadState('networkidle');
      await noSidewaysScroll(page, 'invoice detail');
      expect(await serious(page), `detail ${theme} ${width}`).toEqual([]);
    }
  }
  await visit(page, '/dashboard/money/invoices');
  const filter = page.getByRole('navigation', { name: 'Invoice status filter' });
  await filter.getByRole('link', { name: 'Void' }).click();
  await expect(page).toHaveURL(/status=void/);
  await expect(main(page).getByRole('link', { name: /INV-0900/ })).toHaveCount(0);
  await filter.getByRole('link', { name: 'All' }).click();
  await expect(main(page).getByRole('link', { name: /INV-0900/ })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`SA-06 printing an invoice shows only the paper, dark on white (${theme})`, async ({
    authenticatedPage: page
  }) => {
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme);
    await visit(page, '/dashboard/money/invoices');
    await main(page)
      .getByRole('link', { name: /INV-0900/ })
      .click();
    const paper = page.locator('[data-print-paper]');
    await expect(paper).toBeVisible();
    await page.evaluate(() => {
      window.print = () => document.body.setAttribute('data-printed', '1');
    });
    await page.getByRole('button', { name: 'Print' }).click();
    await expect(page.locator('body[data-printed]')).toHaveCount(1);
    await page.emulateMedia({ media: 'print' });
    await expect(paper).toBeVisible();
    await expect(paper).toContainText('$1,000');
    await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
    await expect(page.getByRole('heading', { level: 1 })).toBeHidden();
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(paper.getByRole('heading', { name: /INV-0900/ })).toHaveCSS(
      'color',
      'rgb(0, 0, 0)'
    );
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  });
}

test('SA-06 J8 agency money, invoices and billing fit a phone', async ({ adminPage: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await visit(page, '/admin/money');
  const create = page.getByRole('button', { name: 'Create synthetic agency workspace' });
  if (await create.isVisible()) {
    await create.click();
    await visit(page, '/admin/money');
  }
  for (const path of ['/admin/money', '/admin/money/invoices', '/admin/money/billing']) {
    await visit(page, path);
    await noSidewaysScroll(page, path);
    expect(await serious(page), path).toEqual([]);
  }
});
