// SA-02: the portal frame adapted from Studio Admin (docs/saas/studio-admin-hq/02-shell.md).
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

const DESKTOP = { width: 1600, height: 900 };
const PHONE = { width: 390, height: 844 };
const ESPRESSO = 'rgb(28, 25, 22)';
const READY = 'Ready Roofing';

const sidebar = (page: Page) => page.locator('[data-slot="sidebar"]').first();
const surface = (page: Page) => page.locator('[data-sidebar="sidebar"]').first();
const areaLinks = (page: Page) =>
  page.locator('[data-slot="sidebar-content"] [data-sidebar="menu-item"] a');
/** The block that holds the page's heading: the width the content setting changes. */
const pageFrame = (page: Page) => page.locator('#main-content div[class*="--content-max"]').first();
const layoutButton = (page: Page) => page.getByRole('button', { name: 'Layout settings' });

async function theme(page: Page, mode: 'light' | 'dark') {
  await page.addInitScript((value) => localStorage.setItem('theme', value), mode);
}

/** Visible links and buttons in the frame that are smaller than 44 px in either direction. */
function smallTargets(page: Page) {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '[data-sidebar="sidebar"] a, [data-sidebar="sidebar"] button, #main-content > div > div > header a, #main-content > div > div > header button, #main-content header.sticky a, #main-content header.sticky button'
      )
    ]
      // Breadcrumb links are text in a line, which WCAG 2.5.8 exempts.
      .filter((el) => el.closest('[data-slot="breadcrumb"]') === null)
      // The sidebar's edge is a mouse shortcut out of the tab order; the same choice has 44 px
      // buttons in the top bar.
      .filter((el) => el.dataset.sidebar !== 'rail')
      .filter((el) => el.offsetParent !== null)
      .map((el) => ({ el, box: el.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5))
      .map(
        ({ el, box }) =>
          `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${Math.round(box.width)}x${Math.round(box.height)}`
      )
  );
}

/** The trigger is server rendered, so a first tap can land before the page is ready for it. */
async function openDrawer(page: Page) {
  const drawer = page.getByRole('dialog', { name: 'Sidebar' });
  await expect(async () => {
    if (!(await drawer.isVisible()))
      await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
    await expect(drawer).toBeVisible({ timeout: 1000 });
  }).toPass();
  return drawer;
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const mode of ['light', 'dark'] as const) {
  test(`the sidebar is espresso with a 3 px brand marker in ${mode} mode`, async ({
    adminPage,
    authenticatedPage
  }) => {
    for (const [page, path, marker] of [
      [adminPage, '/admin', 'rgb(217, 102, 42)'],
      // The client's own color (#2563eb in the fixtures) reaches the marker.
      [authenticatedPage, '/dashboard', 'rgb(37, 99, 235)']
    ] as const) {
      await theme(page, mode);
      await page.setViewportSize(DESKTOP);
      await page.goto(path);
      await expect(surface(page)).toHaveCSS('background-color', ESPRESSO);
      await expect(surface(page)).toHaveCSS('color', 'rgb(244, 241, 234)');
      const active = areaLinks(page).and(page.locator('[aria-current="page"]'));
      await expect(active).toHaveCount(1);
      const before = await active.evaluate((el) => {
        const style = getComputedStyle(el, '::before');
        return [style.width, style.backgroundColor];
      });
      expect(before).toEqual(['3px', marker]);
      expect(await smallTargets(page), `${path} targets under 44 px`).toEqual([]);
    }
  });
}

test('groups keep every area, with Settings and Help in the Account group', async ({
  adminPage,
  authenticatedPage
}) => {
  await adminPage.goto('/admin');
  await expect(sidebar(adminPage).locator('[data-slot="sidebar-group-label"]')).toHaveText([
    'Business',
    'Account'
  ]);
  await expect(areaLinks(adminPage)).toHaveText([
    'Today',
    'Clients',
    'Prospecting',
    'Sales',
    'Money',
    'Settings'
  ]);
  await authenticatedPage.goto('/dashboard');
  await expect(sidebar(authenticatedPage).locator('[data-slot="sidebar-group-label"]')).toHaveText([
    'Workspace',
    'Account'
  ]);
  await expect(areaLinks(authenticatedPage)).toHaveText([
    'Dashboard',
    'Leads',
    'Calls & Bookings',
    'Reputation',
    'Settings',
    'Help'
  ]);
});

test('staff collapse the sidebar and widen the content, and both survive a reload', async ({
  adminPage: page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.goto('/admin');
  const narrow = (await pageFrame(page).boundingBox())!.width;
  expect(narrow).toBe(1280);

  await layoutButton(page).click();
  await page.getByRole('button', { name: 'Collapsed' }).click();
  await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed');
  await page.getByRole('button', { name: 'Full width' }).click();
  await expect
    .poll(async () => (await pageFrame(page).boundingBox())!.width)
    .toBeGreaterThan(narrow);

  await page.reload();
  await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed');
  expect((await pageFrame(page).boundingBox())!.width).toBeGreaterThan(narrow);
  // Collapsed to icons, every area is still there at 44 px.
  await expect(areaLinks(page)).toHaveCount(6);
  await expect.poll(() => smallTargets(page)).toEqual([]);

  // The same choice holds on a tabbed area page.
  await page.goto('/admin/clients');
  expect((await pageFrame(page).boundingBox())!.width).toBeGreaterThan(narrow);

  await layoutButton(page).click();
  await page.getByRole('button', { name: 'Expanded' }).click();
  await page.getByRole('button', { name: 'Centered' }).click();
  await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
  await expect.poll(async () => (await pageFrame(page).boundingBox())!.width).toBe(narrow);
});

test('a client gets no layout controls, whatever the cookies say', async ({
  authenticatedPage: page
}) => {
  await page.context().addCookies([
    { name: 'sidebar_state', value: 'false', domain: 'localhost', path: '/' },
    { name: 'content_width', value: 'full', domain: 'localhost', path: '/' }
  ]);
  await page.setViewportSize(DESKTOP);
  await page.goto('/dashboard');
  await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
  await expect.poll(async () => (await pageFrame(page).boundingBox())?.width).toBe(1280);
  await expect(page.getByRole('button', { name: 'Toggle theme' })).toBeVisible();
  await expect(layoutButton(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Toggle Sidebar' })).toHaveCount(0);
  await page.keyboard.press('Control+b');
  await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
});

test('view as shows the client frame: banner, read only, no staff controls', async ({
  adminPage: page
}) => {
  await page.setViewportSize(DESKTOP);
  await page.context().addCookies([
    { name: 'sidebar_state', value: 'false', domain: 'localhost', path: '/' },
    { name: 'content_width', value: 'full', domain: 'localhost', path: '/' }
  ]);
  await page.goto('/admin/clients');
  await page.getByRole('button', { name: /Switch workspace/ }).click();
  await page.getByRole('button', { name: `View as client: ${READY}` }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  const banner = page.getByRole('region', { name: 'View as client' });
  await expect(banner).toContainText('Viewing only');
  await expect(sidebar(page)).toHaveAttribute('data-state', 'expanded');
  await expect(layoutButton(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Toggle Sidebar' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Account settings' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Kynetic admin' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The banner stays above the frame while the page scrolls.
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect(banner).toBeInViewport();
  await banner.getByRole('link', { name: 'Exit' }).click();
  await expect(page).toHaveURL(/\/admin\/clients$/);
  // Back on the admin side the staff choice is still there.
  await expect(sidebar(page)).toHaveAttribute('data-state', 'collapsed');
});

test('the account menu opens from the top bar and from the sidebar', async ({
  authenticatedPage: page
}) => {
  await page.goto('/dashboard');
  for (const trigger of [
    page.getByRole('button', { name: 'Account menu' }),
    page.locator('[data-user-card]')
  ]) {
    await trigger.click();
    await expect(page.getByRole('menuitem', { name: 'Account settings' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Help' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Account settings' }).click();
  await expect(page).toHaveURL(/\/dashboard\/settings$/);
});

test('the top bar search opens the palette, which lists the areas', async ({ adminPage: page }) => {
  await page.goto('/admin');
  await page.getByRole('button', { name: 'Jump to' }).click();
  await expect(page.getByRole('combobox')).toBeFocused();
  await expect(page.getByRole('combobox')).toHaveAttribute(
    'placeholder',
    'Search pages and contacts'
  );
  await expect(page.getByPlaceholder('Search pages', { exact: true })).toBeVisible();
  await page.getByRole('combobox').fill('sales');
  // Enter opens whatever is highlighted, so wait for the highlight to land.
  await expect(page.getByRole('option', { selected: true })).toContainText('Go to Sales');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/sales$/);
});

test("J8 and J9: the agency day by sidebar and tabs, and the VA's limits", async ({
  adminPage,
  vaPage
}) => {
  await adminPage.goto('/admin');
  const go = (name: string) => sidebar(adminPage).getByRole('link', { name, exact: true }).click();
  const tab = (area: string, name: string) =>
    adminPage
      .getByRole('navigation', { name: `${area} pages` })
      .getByRole('link', { name, exact: true })
      .click();
  await go('Sales');
  await expect(adminPage.getByRole('heading', { level: 1, name: 'Sales' })).toBeVisible();
  await tab('Sales', 'Inbox');
  await expect(adminPage).toHaveURL(/\/admin\/sales\/inbox$/);
  await go('Money');
  await tab('Money', 'Invoices');
  await expect(adminPage).toHaveURL(/\/admin\/money\/invoices$/);
  await tab('Money', 'Billing');
  await expect(adminPage).toHaveURL(/\/admin\/money\/billing$/);

  await vaPage.goto('/admin');
  await expect(areaLinks(vaPage)).toHaveText(['Today', 'Clients', 'Settings', 'Help']);
  await expect(layoutButton(vaPage)).toBeVisible();
  await sidebar(vaPage).getByRole('link', { name: 'Help', exact: true }).click();
  await expect(vaPage).toHaveURL(/\/admin\/help$/);
  for (const path of ['/admin/money', '/admin/prospecting', '/admin/sales'])
    expect((await vaPage.goto(path))?.status(), path).toBe(403);
});

test('on a phone the drawer reaches every area and closes behind you', async ({
  adminPage,
  vaPage,
  authenticatedPage
}) => {
  for (const [page, home] of [
    [adminPage, '/admin'],
    [vaPage, '/admin'],
    [authenticatedPage, '/dashboard']
  ] as const) {
    await page.setViewportSize(PHONE);
    await page.goto(home);
    await expect(layoutButton(page).filter({ visible: true })).toHaveCount(0);
    const drawer = await openDrawer(page);
    await expect(surface(page)).toHaveCSS('background-color', ESPRESSO);
    await expect.poll(() => smallTargets(page)).toEqual([]);
    const labels = await areaLinks(page).allTextContents();
    await drawer.getByRole('link', { name: 'Settings', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${home}/settings$`));
    await expect(drawer).toBeHidden();
    expect(labels.length).toBeGreaterThanOrEqual(4);
    expect(await sideways(page), `${home} sideways scroll`).toBeLessThanOrEqual(0);
  }
});

for (const mode of ['light', 'dark'] as const) {
  for (const [size, viewport] of [
    ['desktop', DESKTOP],
    ['phone', PHONE]
  ] as const) {
    test(`no axe violations in the open frame, ${mode}, ${size}`, async ({
      adminPage,
      vaPage,
      authenticatedPage
    }) => {
      const scan = async (page: Page, what: string) => {
        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
          .analyze();
        expect(
          axe.violations.map((v) => `${v.id} ${v.nodes[0]?.target.join(' ')}`),
          what
        ).toEqual([]);
      };
      for (const [who, page, home] of [
        ['admin', adminPage, '/admin'],
        ['VA', vaPage, '/admin'],
        ['client', authenticatedPage, '/dashboard']
      ] as const) {
        await theme(page, mode);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setViewportSize(viewport);
        await page.goto(home);
        await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
        await scan(page, `${who} page`);
        if (size === 'phone') {
          await openDrawer(page);
          await page.waitForTimeout(300);
          await scan(page, `${who} drawer`);
          await page.keyboard.press('Escape');
          await expect(page.getByRole('dialog', { name: 'Sidebar' })).toBeHidden();
        }
        await page.getByRole('button', { name: 'Jump to' }).click();
        await expect(page.getByRole('combobox')).toBeVisible();
        await page.waitForTimeout(300);
        await scan(page, `${who} search`);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('combobox')).toHaveCount(0);
        await page.getByRole('button', { name: 'Account menu' }).click();
        await expect(page.getByRole('menu')).toBeVisible();
        await page.waitForTimeout(300);
        await scan(page, `${who} account menu`);
        await page.keyboard.press('Escape');
      }
    });
  }
}
