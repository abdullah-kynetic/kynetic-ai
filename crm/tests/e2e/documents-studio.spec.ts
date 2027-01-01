// SA-08: the documents screen in the Studio Admin file manager look
// (docs/saas/studio-admin-hq/08-documents.md). Client B has 61 made up documents.
import AxeBuilder from '@axe-core/playwright';
import { type Browser, type Page } from '@playwright/test';
import { expect, test } from './fixtures';

const OWNER_B = '/tmp/kynetic-crm-e2e-lane-a-owner-b.json';
const PAGE = '/dashboard/documents';
const DESKTOP = { width: 1280, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.SA08_SHOTS;

async function asOwnerB(browser: Browser, run: (page: Page) => Promise<void>) {
  const context = await browser.newContext({ storageState: OWNER_B });
  try {
    await run(await context.newPage());
  } finally {
    await context.close();
  }
}

const main = (page: Page) => page.locator('#main-content');
const downloads = (page: Page) => main(page).getByRole('link', { name: /^Download / });
const folder = (page: Page, name: string) =>
  page.getByRole('region', { name: 'Folders' }).getByRole('link', { name: new RegExp(`^${name}`) });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '#main-content a, #main-content button, #main-content input'
      )
    ]
      .filter((el) => el.closest('[data-slot="breadcrumb"]') === null && el.offsetParent !== null)
      .filter((el) => el.getAttribute('type') !== 'hidden')
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5))
      .map(
        ({ el, box }) =>
          `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${Math.round(box.width)}x${Math.round(box.height)}`
      )
  );

for (const size of [DESKTOP, PHONE]) {
  test(`J6 J11 the owner finds a contract by folder and search and downloads it at ${size.width} px`, async ({
    browser
  }) => {
    await asOwnerB(browser, async (page) => {
      await page.setViewportSize(size);
      // The e2e server has no file storage, so the signed link route is answered here. That the route
      // signs only the caller's own documents is tests/integration/documents-m9.test.ts.
      await page.route('**/api/documents/*/download', (route) =>
        route.fulfill({
          contentType: 'application/pdf',
          headers: { 'content-disposition': 'attachment; filename="sample.pdf"' },
          body: '%PDF-1.7 synthetic'
        })
      );
      await page.goto(PAGE);
      await folder(page, 'Agreements').click();
      await expect(page).toHaveURL(/kind=agreement/);
      await expect(folder(page, 'Agreements')).toHaveAttribute('aria-current', 'true');
      await expect(downloads(page)).toHaveCount(3);

      await page.getByRole('searchbox', { name: 'Search documents' }).fill('signed');
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await expect(page).toHaveURL(/q=signed/);
      await expect(page).toHaveURL(/kind=agreement/);
      await expect(downloads(page)).toHaveCount(1);
      const link = page.getByRole('link', { name: 'Download Sample signed contract' });
      await expect(link).toHaveAttribute('href', /^\/api\/documents\/[0-9a-f-]{36}\/download$/);
      const file = page.waitForEvent('download');
      await link.click();
      expect((await file).suggestedFilename()).toBe('sample.pdf');
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  });
}

test('The list and grid switch keeps the folder, the search and the same links', async ({
  browser
}) => {
  await asOwnerB(browser, async (page) => {
    await page.goto(`${PAGE}?kind=agreement&q=sample`);
    await expect(page).toHaveURL(/\/dashboard\/help\/documents\?kind=agreement&q=sample/);
    const hrefs = () =>
      downloads(page).evaluateAll((all) => all.map((a) => a.getAttribute('href')));
    await expect(downloads(page)).toHaveCount(2);
    const grid = await hrefs();
    await page.getByRole('link', { name: 'List', exact: true }).click();
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page).toHaveURL(/q=sample/);
    await expect(page).toHaveURL(/kind=agreement/);
    await expect(downloads(page)).toHaveCount(2);
    expect(await hrefs()).toEqual(grid);
    await page.getByRole('link', { name: 'Grid', exact: true }).click();
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(downloads(page)).toHaveCount(2);
    expect(await hrefs()).toEqual(grid);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });
});

test('P5 a long library is paged, and a search with no match says so', async ({ browser }) => {
  await asOwnerB(browser, async (page) => {
    await page.goto(PAGE);
    await expect(folder(page, 'All files')).toContainText('61 files');
    await expect(downloads(page)).toHaveCount(24);
    const pages = page.getByRole('navigation', { name: 'Document pages' });
    await expect(pages).toContainText('Showing 1 to 24 of 61');
    await pages.getByRole('link', { name: 'Next' }).click();
    await expect(pages).toContainText('Showing 25 to 48 of 61');
    await pages.getByRole('link', { name: 'Next' }).click();
    await expect(downloads(page)).toHaveCount(13);
    await expect(pages.getByRole('link', { name: 'Next' })).toHaveCount(0);

    await page.getByRole('searchbox', { name: 'Search documents' }).fill('no such file');
    await page.getByRole('searchbox', { name: 'Search documents' }).press('Enter');
    await expect(page.getByRole('heading', { name: 'No files match' })).toBeVisible();
    await page.getByRole('link', { name: 'Show all files' }).click();
    await expect(downloads(page)).toHaveCount(24);
    await expect(page.getByRole('searchbox', { name: 'Search documents' })).toHaveValue('');
  });
});

test('Another client sees none of them and cannot open one by its link', async ({
  browser,
  authenticatedPage
}) => {
  let theirs = '';
  await asOwnerB(browser, async (page) => {
    await page.goto(`${PAGE}?q=signed+contract`);
    theirs = (await downloads(page).first().getAttribute('href'))!;
  });
  await authenticatedPage.goto(`${PAGE}?q=signed+contract`);
  await expect(authenticatedPage.getByRole('heading', { name: 'No files match' })).toBeVisible();
  const response = await authenticatedPage.request.get(theirs, { maxRedirects: 0 });
  expect(response.status()).toBe(404);
});

test('A client with no documents sees one empty state and no controls', async ({
  emptyShopPage: page
}) => {
  await page.goto(PAGE);
  await expect(page.getByRole('heading', { name: 'No documents yet' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Folders' })).toHaveCount(0);
});

for (const mode of ['light', 'dark'] as const) {
  test(`P6 J11 grid and list pass the scan, fit the screen and have 44 px targets in ${mode} mode`, async ({
    browser
  }) => {
    test.setTimeout(240_000);
    await asOwnerB(browser, async (page) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), mode);
      for (const size of [DESKTOP, PHONE, { width: 320, height: 700 }]) {
        await page.setViewportSize(size);
        for (const view of ['grid', 'list']) {
          const at = `${view} at ${size.width} px ${mode}`;
          await page.goto(`${PAGE}${view === 'list' ? '?view=list' : ''}`);
          await expect(downloads(page).first()).toBeVisible();
          expect(await sideways(page), at).toBeLessThanOrEqual(0);
          // The list scrolls inside its own card if it ever has to; here it should not have to.
          if (view === 'list')
            expect(
              await page
                .locator('#main-content [data-slot="table-container"]')
                .evaluate((el) => el.scrollWidth - el.clientWidth),
              at
            ).toBeLessThanOrEqual(0);
          if (size.width <= 390) expect(await smallTargets(page), at).toEqual([]);
          const scan = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          expect(
            scan.violations.map((v) => `${at}: ${v.id} ${v.nodes.map((n) => n.target).join(' ')}`)
          ).toEqual([]);
          if (SHOTS && size.width !== 320)
            await page.screenshot({
              path: `${SHOTS}/${view}-${size.width}-${mode}.png`,
              fullPage: true
            });
        }
      }
    });
  });
}

test('P6 every control is reached by keyboard with a visible focus ring', async ({ browser }) => {
  await asOwnerB(browser, async (page) => {
    await page.goto(`${PAGE}?kind=agreement`);
    await page.getByRole('searchbox', { name: 'Search documents' }).focus();
    const reached: string[] = [];
    // Tab until focus leaves the page's content, so every control after the search box is checked.
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const seen = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const style = getComputedStyle(el);
        return {
          inside: document.getElementById('main-content')!.contains(el) && el.id !== 'main-content',
          name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
          ring: style.boxShadow !== 'none' || style.outlineStyle !== 'none'
        };
      });
      if (!seen.inside) break;
      expect(seen.ring, `focus ring on ${seen.name}`).toBe(true);
      reached.push(seen.name);
    }
    for (const name of ['Search', 'Grid', 'List', 'Download Sample signed contract'])
      expect(reached).toContain(name);
    expect(reached.some((name) => name.startsWith('All files'))).toBe(true);
    await page.getByRole('link', { name: 'List', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('table')).toBeVisible();
  });
});
