import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// Part 7 of docs/saas/studio-admin-hq: the client team page and the agency users page, with the read
// only roles table (journeys J5, J9 and J11, target P6). SHOT_DIR saves the screenshots.
const STAFF = '/tmp/kynetic-crm-e2e-staff.json';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const calm =
  '#nprogress { display: none !important; } *, *::before, *::after { transition: none !important; animation: none !important; }';

async function noSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(0);
}

/** Buttons, fields, selects, tabs and the permission labels that are under 44px tall. */
const short = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '#main-content :is(button, input:not([type=checkbox], [type=hidden]), select, label:has(input[type=checkbox]))'
      )
    ]
      .filter((el) => el.offsetParent !== null && el.getBoundingClientRect().height > 0)
      .filter((el) => el.getBoundingClientRect().height < 43.5)
      .map((el) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent?.trim()}`)
  );

async function scan(page: Page, path: string, name: string, tabs: [string, string]) {
  for (const mode of ['light', 'dark'] as const) {
    await page.goto(path);
    await page.evaluate((m) => localStorage.setItem('theme', m), mode);
    for (const [size, viewport] of [
      ['1280', { width: 1280, height: 900 }],
      ['390', { width: 390, height: 844 }]
    ] as const) {
      await page.setViewportSize(viewport);
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.addStyleTag({ content: calm });
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
      for (const tab of tabs) {
        await page.getByRole('tab', { name: tab }).click();
        const views = tab === 'Roles' ? [''] : ['Table view', 'Grid view'];
        for (const view of views) {
          if (view) await page.getByRole('button', { name: view }).click();
          await page.mouse.move(0, 0);
          const at = `${name}-${tab.toLowerCase()}${view ? `-${view.split(' ')[0]!.toLowerCase()}` : ''}-${mode}-${size}`;
          const { violations } = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          expect(
            violations.map((v) => `${v.id} ${v.nodes[0]?.target.join(',')}`),
            at
          ).toEqual([]);
          await noSidewaysScroll(page);
          expect(await short(page), at).toEqual([]);
          if (process.env.SHOT_DIR)
            await page.screenshot({ path: `${process.env.SHOT_DIR}/${at}.png`, fullPage: true });
        }
      }
    }
  }
}

test('J5 the owner invites staff, sees the roles and revokes the invite', async ({
  authenticatedPage: page
}) => {
  const email = 'new.helper@example.test';
  await page.goto('/dashboard/settings/team');
  await page.getByRole('button', { name: 'Invite staff' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('button', { name: 'Send invite' }).click();
  await expect(dialog).toHaveCount(0);
  const row = page.getByRole('row').filter({ hasText: email });
  await expect(row).toContainText('Invited');

  await page.getByRole('tab', { name: 'Roles' }).click();
  const roles = page.getByRole('region', { name: 'What each role can do' });
  await expect(roles.getByRole('columnheader', { name: 'Owner', exact: true })).toBeVisible();
  await expect(roles.getByRole('columnheader', { name: 'Kynetic admin' })).toHaveCount(0);
  await expect(roles.locator('[data-action="team.manage"] td')).toHaveText(['Yes', 'No']);
  await expect(roles.locator('[data-action="tenant.delete"]')).toHaveCount(0);
  await expect(roles.locator('input, button, select')).toHaveCount(0);

  // Arrow keys move between the two tabs, and only the selected one is in the tab order.
  await page.getByRole('tab', { name: 'Roles' }).press('ArrowLeft');
  await expect(page.getByRole('tab', { name: 'Members' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Members' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Roles' })).toHaveAttribute('tabindex', '-1');
  await page.getByRole('searchbox', { name: 'Search team' }).fill('new.helper');
  await expect(page.getByRole('status').filter({ hasText: '1 person' })).toBeVisible();
  await row.getByRole('button', { name: 'Revoke' }).click();
  await expect(page.getByText('No one matches.')).toBeVisible();
});

test('The owner changes a staff permission, and the layout choice is kept', async ({
  authenticatedPage: page
}) => {
  await page.goto('/dashboard/settings/team');
  const box = page.getByRole('checkbox', { name: /^Can export for/ }).first();
  const was = await box.isChecked();
  for (const next of [!was, was]) {
    const saved = page.waitForResponse(
      (r) => r.url().includes('/api/settings/team/') && r.request().method() === 'PATCH'
    );
    await box.click();
    expect((await saved).ok()).toBe(true);
    await expect(box).toBeChecked({ checked: next });
  }
  await page.getByRole('button', { name: 'Grid view' }).click();
  await expect(page.getByRole('list', { name: 'Team members' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('list', { name: 'Team members' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grid view' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
});

test('A phone starts on cards', async ({ browser }) => {
  const context = await browser.newContext({
    storageState: '/tmp/kynetic-crm-e2e-owner.json',
    userAgent: IPHONE,
    viewport: { width: 390, height: 844 },
    hasTouch: true
  });
  try {
    const page = await context.newPage();
    await page.goto('/dashboard/settings/team');
    await expect(page.getByRole('list', { name: 'Team members' })).toBeVisible();
    await noSidewaysScroll(page);
  } finally {
    await context.close();
  }
});

test('J5 staff still cannot open the team or the roles table', async ({ browser }) => {
  const context = await browser.newContext({ storageState: STAFF });
  try {
    const page = await context.newPage();
    await page.goto('/dashboard/settings/team');
    await expect(
      page.getByRole('status').filter({ hasText: 'You do not have access' })
    ).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Roles' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Invite staff' })).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('The admin sees users in both layouts and the full roles table', async ({
  adminPage: page
}) => {
  await page.goto('/admin/users?q=reset-va@example.test');
  await page.getByRole('button', { name: 'Grid view' }).click();
  const card = page.getByRole('list', { name: 'Users' }).getByRole('listitem');
  await expect(card).toHaveCount(1);
  await expect(card.getByRole('button', { name: 'Reset authenticator' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Deactivate' })).toBeVisible();

  await page.getByRole('button', { name: 'Invite user' }).click();
  await expect(page.getByRole('dialog').getByLabel('Client')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Invite user' })).toBeFocused();

  await page.getByRole('tab', { name: 'Roles' }).click();
  const roles = page.getByRole('region', { name: 'What each role can do' });
  await expect(roles.locator('[data-action="tenant.delete"] td')).toHaveText([
    'Yes',
    'No',
    'No',
    'No'
  ]);
  await expect(roles.locator('input, button, select')).toHaveCount(0);
});

test('J9 the VA can list and invite, and is offered nothing only an admin may do', async ({
  vaPage: page
}) => {
  await page.goto('/admin/users');
  await expect(page.getByRole('button', { name: 'Invite user' })).toBeVisible();
  for (const view of ['Table view', 'Grid view']) {
    await page.getByRole('button', { name: view }).click();
    await expect(page.getByRole('button', { name: 'Reset access' }).first()).toBeVisible();
    for (const name of ['Deactivate', 'Reactivate', 'Reset authenticator'])
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: /^(Role|Kynetic role) of/ })).toHaveCount(0);
  }
});

test('P6 J11 the client team page passes the scan at both sizes in both themes', async ({
  authenticatedPage: page
}) => {
  test.setTimeout(240_000);
  await scan(page, '/dashboard/settings/team', 'team', ['Members', 'Roles']);
});

test('P6 J11 the agency users page passes the scan at both sizes in both themes', async ({
  adminPage: page
}) => {
  test.setTimeout(240_000);
  // The search keeps the screenshots to the made up `a` client and the VAs.
  await scan(page, '/admin/settings/team?q=a%40example', 'users', ['Users', 'Roles']);
});
