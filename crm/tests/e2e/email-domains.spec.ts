import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';

// SPEC-6-01 section 10 and SPEC-6-06 section 10: Settings > Email sending. Every state is drawn on the
// test-only /dev/email-states page (COMPONENT_GALLERY=1) from the same components the real page uses;
// the real page is scanned too, for the owner (tenant A: email marketing on, verified domains) and
// for staff (no permission). Nothing is submitted, so no domain changes and nothing reaches a provider.

const axeTags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22a', 'wcag22aa'];
const calm = '*, *::before, *::after { transition: none !important; animation: none !important; }';

async function scan(page: Page, where: string, include?: string): Promise<string[]> {
  await page.addStyleTag({ content: calm });
  const found: string[] = [];
  for (const [name, size] of [
    ['1280', { width: 1280, height: 900 }],
    ['390', { width: 390, height: 844 }]
  ] as const) {
    await page.setViewportSize(size);
    let axe = new AxeBuilder({ page }).withTags(axeTags);
    if (include) axe = axe.include(include);
    const results = await axe.analyze();
    for (const v of results.violations)
      found.push(
        `${name} ${where}: ${v.id} (${v.impact}) ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`
      );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (name === '390' && overflow > 0) found.push(`${name} ${where}: sideways scroll`);
  }
  return found;
}

test('SPEC-6-01-A8 the domains page renders every state with no axe violations at 1280 and 390 px', async ({
  page
}) => {
  test.setTimeout(120_000);
  await page.goto('/dev/email-states');
  const state = (name: string) => page.locator(`[data-state="${name}"]`);
  await expect(state('Empty')).toContainText(
    'No sending domain yet. Add one so email comes from your business name.'
  );
  await expect(state('Empty').getByRole('button', { name: 'Add domain' })).toBeVisible();
  await expect(state('Pending')).toContainText('Waiting for DNS');
  await expect(state('Pending')).toContainText('DNS changes can take up to 48 hours.');
  await expect(
    state('Pending')
      .getByRole('button', { name: 'Copy value for resend._domainkey.mail.example.test' })
      .first()
  ).toBeVisible();
  await expect(state('Verified')).toContainText('Verified on Dec 1, 2026');
  await expect(state('Verified').getByLabel('From name')).toHaveValue('Acme Remodeling');
  await expect(state('Failed')).toContainText(
    'We could not verify mail.example.test. Check that all records match, then try again.'
  );
  await expect(state('Failed')).toContainText('Does not match yet');
  await expect(state('Error')).toContainText(
    'Could not reach the email service. Your settings are safe. Try again.'
  );
  await expect(state('Module off')).toContainText(
    'Email marketing is not on for your account. Ask Kynetic to turn it on.'
  );
  // the system domain still shows; the marketing one does not
  await expect(state('Module off')).toContainText('notify.example.test');
  await expect(state('Module off').getByRole('article')).toHaveCount(1);
  await expect(state('Flag off')).toContainText(
    'Staff: email domains are switched off in this environment.'
  );
  await expect(state('Loading')).toContainText('Checking your email domains...');
  await expect(state('No permission')).toContainText(
    'Only the account owner can change email domains.'
  );

  const found = await scan(page, 'domain states');

  // At phone width the records are stacked cards with 44 px copy buttons (section 10 "Phone width").
  await page.setViewportSize({ width: 390, height: 844 });
  const copy = state('Pending')
    .getByRole('button', { name: /^Copy value for / })
    .first();
  await expect(copy).toBeVisible();
  const box = await copy.boundingBox();
  expect(box && box.height >= 44 && box.width >= 44, JSON.stringify(box)).toBe(true);

  expect(found, found.join('\n')).toEqual([]);
});

test('SPEC-6-06-A8 the email health card renders every state with no axe violations at 1280 and 390 px', async ({
  page
}) => {
  test.setTimeout(120_000);
  await page.goto('/dev/email-states');
  const state = (name: string) => page.locator(`[data-state="${name}"]`);
  await expect(state('Health loading')).toContainText('Loading email health...');
  await expect(state('Health error')).toContainText('Could not load email health.');
  await expect(state('Health empty')).toContainText('Not enough sends yet to measure.');
  await expect(state('Healthy')).toContainText('Healthy');
  await expect(state('Healthy')).toContainText('0.4%');
  await expect(state('Needs attention')).toContainText(
    'Some emails are bouncing or being reported as spam. Check your list and keep emails relevant.'
  );
  await expect(state('Paused')).toContainText(
    'Marketing email is paused to protect your sending reputation. Kynetic has been told and will help you restart.'
  );
  // rates are written as numbers with words, not shown by color alone
  await expect(state('Paused')).toContainText('Reported as spam');
  await expect(state('Paused')).toContainText('0.2%');
  const found = await scan(page, 'health states');
  expect(found, found.join('\n')).toEqual([]);
});

test('SPEC-6-01-A8 SPEC-6-06-A8 Settings > Email sending renders for the owner and stops staff', async ({
  authenticatedPage,
  browser
}) => {
  test.setTimeout(120_000);
  const found: string[] = [];
  await authenticatedPage.goto('/dashboard/settings/email');
  await expect(
    authenticatedPage.getByRole('heading', { name: 'Email sending', exact: true }).first()
  ).toBeVisible();
  await expect(authenticatedPage.getByRole('region', { name: 'Email domains' })).toContainText(
    'Verified on'
  );
  await expect(authenticatedPage.getByRole('region', { name: 'Email health' })).toBeVisible();
  found.push(...(await scan(authenticatedPage, 'owner page')));

  const staff = await browser.newContext({ storageState: '/tmp/kynetic-crm-e2e-staff.json' });
  try {
    const staffPage = await staff.newPage();
    await staffPage.goto('/dashboard/settings/email');
    await expect(
      staffPage.getByText('Only the account owner can change email domains.')
    ).toBeVisible();
    found.push(...(await scan(staffPage, 'staff page')));
  } finally {
    await staff.close();
  }
  expect(found, found.join('\n')).toEqual([]);
});
